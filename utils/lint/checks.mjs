/** Flashwright: Bun supplies the parsed comments, so strings and template literals are untouched. */
const directive =
  /^(?:@ts-(?:expect-error|ignore|check|nocheck)\b|eslint-(?:disable(?:-next-line|-line)?|enable)\b|istanbul ignore\b|[#@]\s*(?:__PURE__|sourceMappingURL=|sourceURL=)|@vite-ignore\b|\/\s*<reference\b)/;

function standalone(context, comment) {
  const [start, end] = comment.range;
  const text = context.sourceCode.text;
  const before = text.slice(text.lastIndexOf('\n', start - 1) + 1, start).trim();
  const newline = text.indexOf('\n', end);
  const after = text.slice(end, newline === -1 ? text.length : newline).trim();
  return (!before && !after) || (/\.[jt]sx$/.test(context.filename) && before === '{' && after === '}');
}

export default {
  meta: { name: 'flashwright' },
  rules: {
    'jsdoc-only': {
      meta: { type: 'layout', schema: [] },
      create(context) {
        return {
          Program() {
            const source = context.sourceCode;
            for (const comment of source.getAllComments()) {
              if (comment.type === 'Shebang' || directive.test(comment.value.trimStart())) {
                continue;
              }
              if (comment.type === 'Block' && /^\*\s+\S/.test(comment.value)) {
                /** TypeScript reads JSDoc casts directly before the expression they type. */
                if (standalone(context, comment) || (/\.[cm]?jsx?$/.test(context.filename) && /^\*\s*@type\s*\{/.test(comment.value))) {
                  continue;
                }
              }
              context.report({ loc: comment.loc, message: 'Put documentation in a JSDoc block on its own line.' });
            }
          },
        };
      },
    },
    'copyright': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        return {
          Program(node) {
            if (!context.sourceCode.getAllComments().some(comment => comment.value.includes('Copyright'))) {
              context.report({ node, message: 'Missing copyright notice.' });
            }
          },
        };
      },
    },
  },
};
