import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

const alias = {
  '@shared': resolve('src/shared'),
  '@main': resolve('src/main'),
  '@renderer': resolve('src/renderer/src')
}

// The Vercel AI SDK packages are ESM-only; externalizeDepsPlugin would emit bare require() calls for
// them and the CJS main bundle would throw ERR_REQUIRE_ESM at runtime. Exclude them so Rollup bundles
// them (and their nested deps) into the main output instead.
const aiSdkPackages = ['ai', '@ai-sdk/anthropic', '@ai-sdk/openai', 'ollama-ai-provider-v2']

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: aiSdkPackages })],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          // utility process workers are bundled as separate entries
          'workers/ai-worker': resolve('src/workers/ai-worker/index.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias },
    build: {
      rollupOptions: {
        input: { index: resolve('src/preload/index.ts') }
      }
    }
  },
  renderer: {
    root: 'src/renderer',
    resolve: { alias },
    plugins: [react()],
    build: {
      rollupOptions: {
        input: { index: resolve('src/renderer/index.html') }
      }
    }
  }
})
