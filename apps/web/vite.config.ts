import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

const service = process.env.DATAKILN_ORIGIN ?? 'http://127.0.0.1:4777';

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter({ fallback: 'index.html' }) })],
  server: { proxy: { '/api': service, '/practice': service } },
  build: { target: 'es2022' },
});
