import postcss from 'postcss';
import { transform as lightningTransform } from 'lightningcss';
import type { Plugin } from 'vite';

/**
 * Splits a top-level comma-separated CSS selector string cleanly,
 * ignoring commas nested inside parentheses (...) or attribute brackets [...].
 */
function splitSelectorList(selector: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBracket = 0;
  let start = 0;
  let quote: string | null = null;

  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '\\') {
      i++;
    } else if (ch === '(') {
      depthParen++;
    } else if (ch === ')') {
      depthParen = Math.max(0, depthParen - 1);
    } else if (ch === '[') {
      depthBracket++;
    } else if (ch === ']') {
      depthBracket = Math.max(0, depthBracket - 1);
    } else if (ch === ',' && depthParen === 0 && depthBracket === 0) {
      parts.push(selector.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = selector.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Finds the matching closing ')' for the opening '(' at openIdx,
 * respecting strings, escapes, and nested parentheses.
 */
function findMatchingParen(str: string, openIdx: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIdx; i < str.length; i++) {
    const ch = str[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '\\') {
      i++;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Expands CSS Level 4 `:where(...)` and `:is(...)` functional pseudo-classes
 * into standard Chromium 80+ CSS selectors while preserving semantics.
 */
export function downlevelSelectorForWebView(selector: string): string {
  // Strip Chrome-incompatible dark helper if ever emitted by Tailwind v4
  let working = selector.replace(/([^\s,{]+):where\(\.dark,\s*\.dark \*\)/g, (_m, target) => {
    return `:is(.dark ${target}, ${target}.dark)`;
  });

  const expandSingle = (sel: string, depth = 0): string[] => {
    if (depth > 8) return [sel];
    const match = /:(?:where|is)\(/.exec(sel);
    if (!match) return [sel];

    const fnStart = match.index;
    const openParen = fnStart + match[0].length - 1;
    const closeParen = findMatchingParen(sel, openParen);
    if (closeParen === -1) return [sel];

    const prefix = sel.slice(0, fnStart);
    const inner = sel.slice(openParen + 1, closeParen);
    const suffix = sel.slice(closeParen + 1);

    const alternatives = splitSelectorList(inner);
    const results: string[] = [];

    for (const alt of alternatives) {
      // Special safety: drop Mozilla-only :-moz-focusring from valid Chromium chains
      if (alt.includes(':-moz-focusring')) continue;
      // Preserve simple unwrapping when valid; if compound prefix (e.g. `abbr` + `[title]` -> `abbr[title]`)
      const combined = `${prefix}${alt}${suffix}`;
      results.push(...expandSingle(combined, depth + 1));
    }
    return results.length > 0 ? results : [sel];
  };

  const expanded: string[] = [];
  for (const part of splitSelectorList(working)) {
    for (const out of expandSingle(part)) {
      if (out && !expanded.includes(out)) expanded.push(out);
    }
  }
  return expanded.join(', ');
}

/**
 * Downlevels compiled CSS (Tailwind v4 + custom styles) for Android 11 / Chromium 80+ WebViews:
 * - Unwraps @layer blocks in document cascade order
 * - Unwraps @layer properties variable initialization for pre-Chrome-85 WebViews
 * - Expands :where() / :is() selectors to Chrome 80+ compatible selectors
 * - Adds sRGB gradient position fallback before `in oklab/oklch` inside @supports
 * - Preserves `vh` fallbacks before `dvh` declarations
 * - Adds @supports not (scale: 1) `transform` fallbacks for individual translate/scale/rotate rules
 * - Runs Lightning CSS targeting Chrome 80 + Safari 14 (lowers inset, logical shorthands, modern rgb())
 */
export function downlevelCssForOldWebView(rawCss: string, filename = 'style.css'): string {
  const root = postcss.parse(rawCss);

  // 1. Unwrap @layer statements and @layer blocks cleanly in exact cascade order
  root.walkAtRules('layer', (layerRule) => {
    const layerName = (layerRule.params || '').trim();
    if (!layerRule.nodes || layerRule.nodes.length === 0) {
      layerRule.remove();
      return;
    }

    // For `@layer properties`, Tailwind wraps `*, ::before, ::after` inside `@supports (-webkit-hyphens:none)...`
    // which evaluates false on Chrome 80-84 Android WebViews (causing --tw-shadow / --tw-translate-x to be undefined).
    if (layerName === 'properties') {
      const extractedNodes: postcss.ChildNode[] = [];
      layerRule.each((child) => {
        if (child.type === 'atrule' && child.name === 'supports' && child.nodes) {
          child.each((inner) => {
            extractedNodes.push(inner.clone());
          });
        } else {
          extractedNodes.push(child.clone());
        }
      });
      layerRule.replaceWith(...extractedNodes);
      return;
    }

    layerRule.replaceWith(...layerRule.nodes.map((n) => n.clone()));
  });

  const oklabGradientRules: Array<{ parentMedia?: string; selector: string; value: string }> = [];
  const legacyTransformFallbacks: Array<{ parentMedia?: string; selector: string; decls: Array<{ prop: string; value: string }> }> = [];

  // 2. Transform selectors & declarations outside @keyframes
  root.walkRules((rule) => {
    const parentAtRule = rule.parent?.type === 'atrule' ? (rule.parent as postcss.AtRule) : null;
    if (parentAtRule && /keyframes$/i.test(parentAtRule.name)) {
      return;
    }

    // Normalize :where() / :is() selectors
    if (rule.selector.includes(':where(') || rule.selector.includes(':is(')) {
      rule.selector = downlevelSelectorForWebView(rule.selector);
    }

    const parentMedia =
      parentAtRule && parentAtRule.name === 'media' ? parentAtRule.params : undefined;

    // Collect `dvh` declarations and `inset*` shorthand expansions for Chrome 80-86
    const dvhFallbacks: Array<{ target: postcss.Declaration; prop: string; value: string }> = [];
    const insetExpansions: Array<{ target: postcss.Declaration; decls: Array<{ prop: string; value: string }> }> = [];
    const individualTransformDecls: Array<{ prop: string; value: string }> = [];

    rule.walkDecls((decl) => {
      // Expand `inset`, `inset-inline`, and `inset-block` (added in Chrome 87) when single-token value
      if (decl.prop === 'inset' || decl.prop === 'inset-inline' || decl.prop === 'inset-block') {
        const trimmed = decl.value.trim();
        const isSingleToken = !/\s+(?![^()]*\))/.test(trimmed);
        if (isSingleToken) {
          if (decl.prop === 'inset') {
            insetExpansions.push({
              target: decl,
              decls: [
                { prop: 'top', value: trimmed },
                { prop: 'right', value: trimmed },
                { prop: 'bottom', value: trimmed },
                { prop: 'left', value: trimmed },
              ],
            });
          } else if (decl.prop === 'inset-inline') {
            insetExpansions.push({
              target: decl,
              decls: [
                { prop: 'left', value: trimmed },
                { prop: 'right', value: trimmed },
              ],
            });
          } else {
            insetExpansions.push({
              target: decl,
              decls: [
                { prop: 'top', value: trimmed },
                { prop: 'bottom', value: trimmed },
              ],
            });
          }
        }
      }

      // Fix gradient color-space (`in oklab`, `in oklch`, etc.) failing in Chromium <111
      if (
        decl.prop === '--tw-gradient-position' &&
        /\s+in\s+(?:oklab|oklch|hsl|lch|lab|srgb(?:-linear)?)/i.test(decl.value)
      ) {
        oklabGradientRules.push({
          parentMedia,
          selector: rule.selector,
          value: decl.value,
        });
        decl.value = decl.value.replace(
          /\s+in\s+(?:oklab|oklch|hsl|lch|lab|srgb(?:-linear)?)(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?/gi,
          ''
        );
      }

      // Add `vh` fallback directly before `dvh` values
      if (/\bdvh\b/.test(decl.value) || /\d+dvh\b/.test(decl.value)) {
        const vhValue = decl.value.replace(/(\d+(?:\.\d+)?)dvh\b/g, '$1vh');
        if (vhValue !== decl.value) {
          dvhFallbacks.push({ target: decl, prop: decl.prop, value: vhValue });
        }
      }

      // Record individual CSS transform properties (added in Chrome 104)
      if (decl.prop === 'translate' || decl.prop === 'scale' || decl.prop === 'rotate') {
        individualTransformDecls.push({ prop: decl.prop, value: decl.value });
      }
    });

    for (const exp of insetExpansions) {
      exp.target.replaceWith(...exp.decls.map((d) => postcss.decl(d)));
    }

    for (const fb of dvhFallbacks) {
      const alreadyHasVh = rule.some(
        (n) => n.type === 'decl' && n.prop === fb.prop && n.value === fb.value
      );
      if (!alreadyHasVh) {
        fb.target.cloneBefore({ prop: fb.prop, value: fb.value });
      }
    }

    if (individualTransformDecls.length > 0) {
      legacyTransformFallbacks.push({
        parentMedia,
        selector: rule.selector,
        decls: individualTransformDecls,
      });
    }
  });

  // 3. Re-add `in oklab` gradient enhancement behind `@supports (color: color-mix(in lab, red, red))` for modern Chrome 111+
  if (oklabGradientRules.length > 0) {
    const supportsGrad = postcss.atRule({
      name: 'supports',
      params: '(color: color-mix(in lab, red, red))',
    });
    for (const item of oklabGradientRules) {
      const gradRule = postcss.rule({ selector: item.selector });
      gradRule.append({ prop: '--tw-gradient-position', value: item.value });
      if (item.parentMedia) {
        const mRule = postcss.atRule({ name: 'media', params: item.parentMedia });
        mRule.append(gradRule);
        supportsGrad.append(mRule);
      } else {
        supportsGrad.append(gradRule);
      }
    }
    root.append(supportsGrad);
  }

  // 4. Emit `@supports not (scale: 1)` transform fallbacks for Chrome 80-103 WebViews
  if (legacyTransformFallbacks.length > 0) {
    const supportsLegacy = postcss.atRule({
      name: 'supports',
      params: 'not (scale: 1)',
    });
    for (const item of legacyTransformFallbacks) {
      const hasVarTranslate = item.decls.some(
        (d) => d.prop === 'translate' && d.value.includes('--tw-translate')
      );
      const hasVarScale = item.decls.some(
        (d) => d.prop === 'scale' && d.value.includes('--tw-scale')
      );
      const rotateDecl = item.decls.find((d) => d.prop === 'rotate');
      const staticScaleDecl = item.decls.find(
        (d) => d.prop === 'scale' && !d.value.includes('--tw-scale')
      );
      const staticTranslateDecl = item.decls.find(
        (d) => d.prop === 'translate' && !d.value.includes('--tw-translate')
      );

      const parts: string[] = [];
      if (hasVarTranslate) {
        parts.push('translate3d(var(--tw-translate-x, 0), var(--tw-translate-y, 0), 0)');
      } else if (staticTranslateDecl) {
        const coords = staticTranslateDecl.value.trim().split(/\s+/);
        parts.push(`translate3d(${coords[0] || '0'}, ${coords[1] || '0'}, 0)`);
      }
      if (hasVarScale) {
        parts.push('scale(var(--tw-scale-x, 1), var(--tw-scale-y, 1))');
      } else if (staticScaleDecl) {
        parts.push(`scale(${staticScaleDecl.value.trim().split(/\s+/).join(', ')})`);
      }
      if (rotateDecl) {
        parts.push(`rotate(${rotateDecl.value.trim()})`);
      }

      if (parts.length > 0) {
        const legRule = postcss.rule({ selector: item.selector });
        legRule.append({ prop: 'transform', value: parts.join(' ') });
        if (item.parentMedia) {
          const mRule = postcss.atRule({ name: 'media', params: item.parentMedia });
          mRule.append(legRule);
          supportsLegacy.append(mRule);
        } else {
          supportsLegacy.append(legRule);
        }
      }
    }
    if (supportsLegacy.nodes && supportsLegacy.nodes.length > 0) {
      root.append(supportsLegacy);
    }
  }

  const intermediateCss = root.toString();

  // 5. Downlevel CSS properties (`inset`, `margin-inline`, `rgb(r g b / a)`) & preserve `vh` fallbacks via Lightning CSS
  const optimized = lightningTransform({
    filename,
    code: Buffer.from(intermediateCss),
    targets: {
      chrome: 80 << 16,
      safari: 14 << 16,
    },
    minify: true,
  });

  return optimized.code.toString();
}

export function androidWebviewCssCompatPlugin(): Plugin {
  return {
    name: 'fileworks-android-webview-css-compat',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const [fileName, asset] of Object.entries(bundle)) {
        if (asset.type === 'asset' && fileName.endsWith('.css')) {
          const sourceText =
            typeof asset.source === 'string'
              ? asset.source
              : Buffer.from(asset.source).toString('utf8');
          asset.source = downlevelCssForOldWebView(sourceText, fileName);
        }
      }
    },
  };
}
