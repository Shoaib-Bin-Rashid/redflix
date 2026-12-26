import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Redflix', short_name: 'Redflix', description: 'Open films that fit into your data pack', start_url: '/browse',
    display: 'standalone', background_color: '#12100d', theme_color: '#12100d',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  };
}
