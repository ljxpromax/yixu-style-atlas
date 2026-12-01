import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root=path.dirname(fileURLToPath(import.meta.url));
export default defineConfig({root,base:'/',publicDir:path.resolve(root,'../public'),plugins:[react()],build:{outDir:path.resolve(root,'../.desktop-build/app/renderer'),emptyOutDir:true,target:'chrome136'},css:{postcss:path.resolve(root,'..')}});
