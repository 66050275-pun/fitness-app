/**
 * Loads app modules that plain `node --test` cannot: the store, the vault and the screens use extensionless
 * imports, TypeScript parameter properties, stylesheets and image files, which Vite handles but Node does not.
 * Stylesheets load as nothing, and an image, the recogniser runtime or its worker as a harmless data: URL naming the file.
 * Test-only; nothing under src/ knows about it.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';

const isFile = (url: URL) => existsSync(url) && statSync(url).isFile();
const ASSET = /\.(?:css|png|webp|wasm)(?:\?.*)?$|\?worker&inline$/;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (ASSET.test(specifier)) return { url: `asset:${specifier}`, shortCircuit: true };
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const asTypeScript = new URL(`${specifier}.ts`, context.parentURL);
      if (!isFile(new URL(specifier, context.parentURL)) && isFile(asTypeScript)) {
        return { url: asTypeScript.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith('asset:')) {
      return { format: 'module', source: `export default ${JSON.stringify(`data:,${url.slice('asset:'.length)}`)};`, shortCircuit: true };
    }
    if (url.startsWith('file:') && url.endsWith('.ts') && !url.includes('/node_modules/')) {
      return {
        format: 'module',
        source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform' }),
        shortCircuit: true,
      };
    }
    return nextLoad(url, context);
  },
});
