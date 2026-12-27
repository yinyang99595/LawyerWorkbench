import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  root: '.',
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // 拆出稳定的第三方依赖块：避免单个渲染层 chunk 超过 1 MB 触发 esbuild 临时文件路径，
        // 同时让应用代码更新时浏览器可复用依赖缓存。
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'vendor-react';
          if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
          if (id.includes('node_modules/zod')) return 'vendor-zod';
          return undefined;
        }
      }
    }
  },
  optimizeDeps: {
    exclude: ['lucide-react', 'react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime']
  }
});
