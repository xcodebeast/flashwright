/**
  Copyright (c) Microsoft Corporation.

  Licensed under the Apache License, Version 2.0 (the "License");
  you may not use this file except in compliance with the License.
  You may obtain a copy of the License at

      http://www.apache.org/licenses/LICENSE-2.0

  Unless required by applicable law or agreed to in writing, software
  distributed under the License is distributed on an "AS IS" BASIS,
  WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
  See the License for the specific language governing permissions and
  limitations under the License.
 */

import * as React from 'react';
import type * as trace from '@isomorphic/trace/trace';
import type { TraceModel } from '@isomorphic/trace/traceModel';

export type VideoThumbnail = {
  timestamp: number;
  url: string;
  width: number;
  height: number;
};

export type VideoSource = {
  /** Blob url of the whole video, so that the player can seek without range requests. */
  readonly url: string | undefined;
  /** Keyframes for the film strip, the player renders the video itself. */
  readonly thumbnails: VideoThumbnail[];
};

type CacheEntry = {
  url: string | undefined;
  thumbnails: VideoThumbnail[];
  listeners: Set<() => void>;
  controller?: AbortController;
};

const cache = new Map<string, CacheEntry>();
const emptySource: VideoSource = { url: undefined, thumbnails: [] };

const maxThumbnails = 120;
const thumbnailsPerSecond = 2;

/**
 * Flashwright: only committed consumers own URLs. Keep a shared video alive while either the
 * film strip or playback needs it, even when one of them switches away first.
 */
export function useVideoSources(model: TraceModel | undefined): VideoSource[] {
  const [, setVersion] = React.useState(0);
  const videos = React.useMemo(() => model?.videos.map(video => ({ video, url: model.createRelativeUrl(`file/${video.file}`) })) ?? [], [model]);
  React.useEffect(() => {
    const listener = () => setVersion(version => version + 1);
    const subscribed = new Map<string, CacheEntry>();
    for (const { video, url } of videos) {
      const entry = ensureEntry(video, url);
      entry.listeners.add(listener);
      subscribed.set(url, entry);
    }
    /** A shared source may have finished loading between render and subscription. */
    if (subscribed.size) {
      listener();
    }
    return () => {
      for (const [url, entry] of subscribed) {
        entry.listeners.delete(listener);
        if (!entry.listeners.size) {
          cache.delete(url);
          disposeEntry(entry);
        }
      }
    };
  }, [videos]);
  return videos.map(({ url }) => cache.get(url) ?? emptySource);
}

function ensureEntry(video: trace.VideoTraceEvent, videoUrl: string): CacheEntry {
  const entry: CacheEntry = cache.get(videoUrl) ?? { url: undefined, thumbnails: [], listeners: new Set() };
  if (!entry.controller) {
    cache.set(videoUrl, entry);
    entry.controller = new AbortController();
    const { signal } = entry.controller;
    void generateThumbnails(entry, video, videoUrl, signal).catch(() => {
      /** Leave a failed source eligible for retry by the next subscriber. */
      if (!signal.aborted) {
        disposeEntry(entry);
        for (const listener of entry.listeners) {
          listener();
        }
      }
    });
  }
  return entry;
}

function disposeEntry(entry: CacheEntry) {
  entry.controller?.abort();
  entry.controller = undefined;
  if (entry.url) {
    URL.revokeObjectURL(entry.url);
    entry.url = undefined;
  }
  for (const frame of entry.thumbnails) {
    URL.revokeObjectURL(frame.url);
  }
  entry.thumbnails = [];
}

async function generateThumbnails(entry: CacheEntry, video: trace.VideoTraceEvent, videoUrl: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(videoUrl, { signal });
  if (!response.ok) {
    throw new Error('video failed to load');
  }
  const blob = await response.blob();
  signal.throwIfAborted();
  const objectUrl = URL.createObjectURL(blob);
  entry.url = objectUrl;
  for (const listener of entry.listeners) {
    listener();
  }
  const element = document.createElement('video');
  element.muted = true;
  element.preload = 'auto';
  element.src = objectUrl;
  try {
    await waitForMediaEvent(element, 'loadedmetadata', signal);
    let duration = element.duration;
    if (!isFinite(duration) || duration <= 0) {
      await seek(element, Number.MAX_SAFE_INTEGER, signal);
      duration = element.duration;
      if (!isFinite(duration) || duration <= 0) {
        return;
      }
    }
    const width = element.videoWidth || video.width;
    const height = element.videoHeight || video.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }
    const count = Math.max(1, Math.min(maxThumbnails, Math.ceil(duration * thumbnailsPerSecond)));
    const step = duration / count;
    for (let i = 0; i <= count; ++i) {
      const time = Math.min(i * step, Math.max(0, duration - 0.001));
      await seek(element, time, signal);
      context.drawImage(element, 0, 0, width, height);
      const frame = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
      /** Canvas encoding cannot be cancelled, and may finish after cleanup. */
      signal.throwIfAborted();
      if (!frame) {
        continue;
      }
      entry.thumbnails.push({
        timestamp: video.timestamp + time * 1000,
        url: URL.createObjectURL(frame),
        width,
        height,
      });
      for (const listener of entry.listeners) {
        listener();
      }
    }
  } finally {
    /** The blob url outlives thumbnail generation, the player seeks in it. */
    element.removeAttribute('src');
    element.load();
  }
}

async function seek(element: HTMLVideoElement, time: number, signal: AbortSignal): Promise<void> {
  if (Math.abs(element.currentTime - time) < 0.001 && element.readyState >= 2) {
    return;
  }
  element.currentTime = time;
  await waitForMediaEvent(element, 'seeked', signal);
}

/** An aborted seek may never dispatch another media event. */
async function waitForMediaEvent(element: HTMLVideoElement, event: 'loadedmetadata' | 'seeked', signal: AbortSignal) {
  signal.throwIfAborted();
  const listeners = new AbortController();
  try {
    await new Promise<void>((resolve, reject) => {
      const options = { signal: listeners.signal };
      element.addEventListener(event, () => resolve(), options);
      element.addEventListener('error', () => reject(new Error('video failed to load')), options);
      signal.addEventListener('abort', () => reject(signal.reason), options);
    });
  } finally {
    listeners.abort();
  }
}
