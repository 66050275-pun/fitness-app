import { defineConfig } from "vite";
import foodModel from "./src/data/foodEmbeddingModel.json";

// The dish recogniser: its pinned file, and the hosts Hugging Face redirects that address to.
const recogniserSources = `${foodModel.url} https://us.aws.cdn.hf.co https://us.gcp.cdn.hf.co https://cas-bridge.xethub.hf.co`;

export default defineConfig({
  // Keep built asset URLs relative so the app also works inside Streamlit's component iframe.
  base: "./",
  build: { assetsInlineLimit: 2 * 1024 * 1024 },
  // Only the worker imports it, so the dev server would find it late and reload the page during the first scan.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  experimental: {
    renderBuiltUrl(filename, context) {
      // The Streamlit host embeds this JS inline: import.meta.url is about:srcdoc.
      // Keep PNG and recogniser runtime URLs as path strings so the app can choose its local asset route.
      if (context.hostType === 'js' && /\.(?:png|wasm)$/.test(filename))
        return { runtime: JSON.stringify(`./${filename}`) };
    },
  },
  plugins: [{
    name: 'private-preview-policy',
    apply: 'build',
    transformIndexHtml(html) {
      // Inline handlers are retained by this prototype; all dynamic arguments are encoded.
      // Provider product images load only on the explicit online search results.
      // The dish recogniser runs WebAssembly in a worker made from this bundle (blob:), and loads its runtime from this app.
      const policy = `default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://images.openfoodfacts.org/images/products/ https://static.openfoodfacts.org/images/products/; font-src data:; connect-src 'self' https://world.openfoodfacts.org/cgi/search.pl ${recogniserSources}; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; worker-src blob:`;
      return html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`);
    },
  }],
});
