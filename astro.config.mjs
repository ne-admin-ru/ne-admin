import responsiveTables from './src/responsive-tables.mjs';
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';

export default defineConfig({
  site: 'https://ne-admin.ru',
  base: '/',
  integrations: [mdx()],
  markdown: {
    rehypePlugins: [responsiveTables],
    shikiConfig: {
      theme: 'github-dark'
    }
  }
});
