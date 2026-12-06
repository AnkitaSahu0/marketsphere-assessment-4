import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    screens: {
      xs: '420px',
      sm: '640px',
      md: '768px',
      lg: '1024px',
      xl: '1280px',
      '2xl': '1536px',
    },
    extend: {
      colors: {
        canvas: '#FAF9F6',
        surface: '#FFFFFF',
        stone: '#EFECE5',
        hairline: '#E2DDD3',
        obsidian: '#0C0F0E',
        ink: {
          DEFAULT: '#0C0F0E',
          muted: '#4B524E',
          subtle: '#737974',
        },
        terracotta: {
          DEFAULT: '#E04F26',
          hover: '#C43E18',
          soft: '#FDECE7',
        },
        gold: {
          DEFAULT: '#C4922A',
          soft: '#FBF5E6',
        },
        sage: {
          DEFAULT: '#157A4B',
          soft: '#E8F5EE',
        },
        ochre: {
          DEFAULT: '#C26D0E',
          soft: '#FEF3E2',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        serif: ['var(--font-serif)', 'Georgia', 'serif'],
        mono: ['var(--font-mono)', 'monospace'],
      },
    },
  },
  plugins: [],
};

export default config;
