/**
 * Copyright (c) Microsoft Corporation.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * Flashwright: hardware GPU rendering for headless Chromium (the `gpu` launch option and test
 * option). Headless Chromium renders on the CPU, through SwiftShader. These switches move
 * compositing, rasterization and WebGL to the machine's GPU. Pages with WebGL, canvas animations or
 * CSS filters then render many times faster and stop taking CPU cores from the other workers; pages
 * without them gain nothing, and the GPU process takes 50-200 ms longer to start.
 *
 * Whether the switches give a hardware GPU depends on the machine: with no driver or no device,
 * they leave pages with no WebGL at all. Before the first such launch, a probe starts the browser
 * with them and reads WebGL's renderer. The verdict is kept per machine, driver and executable in a
 * small file, so launches after that cost nothing.
 */

import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { debugLogger } from './debugLogger';

/**
 * Only tried on Linux, through Vulkan, which picks the discrete GPU when there is one. Videos stay
 * on the CPU: these switches also turn on hardware decoding through VA-API, which on NVIDIA fails
 * and takes the GPU process down, along with the WebGL contexts of every page. It would also make
 * the page report codecs that it cannot play with gpu: 'off', such as HEVC.
 */
const linuxSwitches = ['--enable-gpu', '--use-gl=angle', '--use-angle=vulkan', '--ignore-gpu-blocklist', '--disable-accelerated-video-decode'];

const verdictFile = path.join(os.tmpdir(), 'flashwright-gpu.json');
const maxVerdicts = 50;
const probeTimeout = 10000;

type Verdict = { machine: string; hardware: boolean; renderer: string; probedAt: number };

function readVerdicts(): Record<string, Verdict> {
  try {
    return JSON.parse(fs.readFileSync(verdictFile, 'utf8'));
  } catch {
    return {};
  }
}

function writeVerdict(key: string, verdict: Verdict) {
  try {
    const verdicts = readVerdicts();
    verdicts[key] = verdict;
    const recent = Object.entries(verdicts)
      .sort((a, b) => b[1].probedAt - a[1].probedAt)
      .slice(0, maxVerdicts);
    /** Write a sibling file and rename it, so concurrent workers never read a partial file. */
    const temporary = `${verdictFile}.${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify(Object.fromEntries(recent)));
    fs.renameSync(temporary, verdictFile);
  } catch {}
}

function fileSignature(file: string): string {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  return stat ? `${file}:${stat.size}:${stat.mtimeMs}` : '';
}

function listDirectory(directory: string): string[] {
  try {
    return fs.readdirSync(directory).sort();
  } catch {
    return [];
  }
}

function hasGpuDevice(): boolean {
  return listDirectory('/dev/dri').some(name => name.startsWith('renderD')) || fs.existsSync('/dev/nvidia0');
}

/** What a driver update, a new device or a reboot into another kernel changes. */
let machineKey: string | undefined;
function machine(): string {
  if (machineKey === undefined) {
    const parts = [os.release(), ...listDirectory('/dev/dri')];
    try {
      parts.push(fs.readFileSync('/proc/driver/nvidia/version', 'utf8'));
    } catch {}
    for (const directory of ['/usr/share/vulkan/icd.d', '/etc/vulkan/icd.d']) {
      parts.push(...listDirectory(directory).map(name => fileSignature(path.join(directory, name))));
    }
    for (const name of [
      'VK_ICD_FILENAMES',
      'VK_DRIVER_FILES',
      'VK_ADD_DRIVER_FILES',
      'DRI_PRIME',
      '__GLX_VENDOR_LIBRARY_NAME',
      '__EGL_VENDOR_LIBRARY_FILENAMES',
    ]) {
      parts.push(`${name}=${process.env[name] ?? ''}`);
    }
    machineKey = crypto.createHash('sha1').update(parts.join('\n')).digest('hex').slice(0, 16);
  }
  return machineKey;
}

function verdictKey(executable: string) {
  return crypto
    .createHash('sha1')
    .update(`${machine()}\n${fileSignature(executable)}`)
    .digest('hex')
    .slice(0, 16);
}

const probes = new Map<string, Promise<boolean>>();

/** The switches that give `executable` a hardware GPU in headless mode, or none when it cannot have one. */
export async function hardwareGpuSwitches(executable: string): Promise<string[]> {
  if (process.platform !== 'linux' || !hasGpuDevice()) {
    return [];
  }
  const key = verdictKey(executable);
  const cached = readVerdicts()[key];
  if (cached) {
    return cached.hardware ? linuxSwitches : [];
  }
  let probe = probes.get(key);
  if (!probe) {
    probe = probeRenderer(executable).then(renderer => {
      const hardware = !!renderer && !/swiftshader|llvmpipe|softpipe|software/i.test(renderer);
      debugLogger.log('browser', `<gpu probe> ${hardware ? 'hardware' : 'no hardware'} GPU: ${renderer || 'no WebGL'}`);
      writeVerdict(key, { machine: machine(), hardware, renderer, probedAt: Date.now() });
      return hardware;
    });
    probes.set(key, probe);
  }
  return (await probe) ? linuxSwitches : [];
}

export type GpuMode = 'off' | 'on' | 'auto';

/**
 * The gpu option's default: FLASHWRIGHT_GPU when set, otherwise 'auto' outside CI on a Linux
 * machine with a GPU device, where the probe can find out whether Chromium can use it.
 */
export function defaultGpuMode(): GpuMode {
  const value = process.env.FLASHWRIGHT_GPU;
  if (value === 'off' || value === 'on' || value === 'auto') {
    return value;
  }
  if (process.env.CI || process.platform !== 'linux' || !hasGpuDevice()) {
    return 'off';
  }
  return 'auto';
}

/**
 * For the test runner, which decides before any browser launches whether to give tests GPU
 * workers: true when this machine cannot render on a GPU, as far as the probes so far tell.
 */
export function knownWithoutHardwareGpu(): boolean {
  if (process.platform !== 'linux' || !hasGpuDevice()) {
    return true;
  }
  const verdicts = Object.values(readVerdicts()).filter(verdict => verdict.machine === machine());
  return !!verdicts.length && verdicts.every(verdict => !verdict.hardware);
}

/** Starts the browser with the switches on a page that reads WebGL's renderer, and prints the page. */
async function probeRenderer(executable: string): Promise<string> {
  const userDataDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'flashwright-gpu-probe-'));
  const page = `data:text/html,<body><script>const gl = document.createElement('canvas').getContext('webgl'); const info = gl && gl.getExtension('WEBGL_debug_renderer_info'); document.body.textContent = 'renderer:' + (info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '') + ':end';</script>`;
  try {
    return await new Promise<string>(resolve => {
      const child = spawn(
        executable,
        [
          '--headless',
          '--no-sandbox',
          '--mute-audio',
          '--disable-extensions',
          `--user-data-dir=${userDataDir}`,
          ...linuxSwitches,
          '--dump-dom',
          page,
        ],
        { stdio: ['ignore', 'pipe', 'ignore'] }
      );
      let output = '';
      child.stdout.on('data', chunk => (output += chunk));
      const timer = setTimeout(() => child.kill('SIGKILL'), probeTimeout);
      const done = () => {
        clearTimeout(timer);
        resolve(/renderer:(.*?):end/.exec(output)?.[1] ?? '');
      };
      child.on('error', done);
      child.on('close', done);
    });
  } finally {
    await fs.promises.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}
