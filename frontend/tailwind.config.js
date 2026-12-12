/** @type {import('tailwindcss').Config} */
// Design tokens for the Global Banking Platform. Semantic surfaces come from CSS variables (see styles/index.css)
// so light and dark mode share one component vocabulary; the scales below are the brand palette.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    screens: { xs: '420px', sm: '640px', md: '768px', lg: '1024px', xl: '1280px', '2xl': '1536px' },
    extend: {
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', '-apple-system', 'Roboto', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Code', 'Consolas', 'monospace'],
      },
      colors: {
        // Primary: deep navy / indigo.
        brand: {
          50: '#F3F4FB', 100: '#E6E8F6', 200: '#CBD0EC', 300: '#A3ABDB', 400: '#7681C3', 500: '#515DA8',
          600: '#3E478C', 700: '#2F3772', 800: '#262C5B', 900: '#1C2145', 950: '#11142B',
        },
        // Success: professional green (class names kept as `olive` for compatibility).
        olive: {
          50: '#EFF8F1', 100: '#D9EFDF', 200: '#B4DFC1', 300: '#82C89A', 400: '#4FAD71', 500: '#2F9255',
          600: '#227744', 700: '#1D5F38', 800: '#1A4C2F', 900: '#163F28',
        },
        // Accent: restrained teal.
        accent: {
          50: '#EEFAF7', 100: '#D5F3EC', 200: '#A9E6D8', 300: '#6FD3BF', 400: '#3BBBA4', 500: '#1F9E8A',
          600: '#177F70', 700: '#146457',
        },
        // Error: muted red, reserved for genuine problems.
        danger: { 50: '#FDF3F3', 100: '#FBE3E3', 200: '#F5C4C4', 500: '#C93B44', 600: '#B4232C', 700: '#951C24' },
        surface: 'rgb(var(--surface) / <alpha-value>)',
        'surface-2': 'rgb(var(--surface-2) / <alpha-value>)',
        canvas: 'rgb(var(--canvas) / <alpha-value>)',
        line: 'rgb(var(--line) / <alpha-value>)',
        'line-strong': 'rgb(var(--line-strong) / <alpha-value>)',
        ink: 'rgb(var(--ink) / <alpha-value>)',
        muted: 'rgb(var(--muted) / <alpha-value>)',
      },
      boxShadow: {
        card: '0 1px 2px rgb(16 24 40 / 0.04), 0 1px 3px rgb(16 24 40 / 0.05)',
        raised: '0 4px 12px -4px rgb(16 24 40 / 0.10), 0 1px 3px rgb(16 24 40 / 0.06)',
        pop: '0 12px 32px -8px rgb(16 24 40 / 0.18), 0 4px 8px -4px rgb(16 24 40 / 0.08)',
        focus: '0 0 0 3px rgb(81 93 168 / 0.25)',
      },
      borderRadius: { lg: '0.5rem', xl: '0.75rem', '2xl': '1rem', '3xl': '1.25rem' },
      fontSize: {
        '2xs': ['11px', '16px'],
      },
      keyframes: {
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-up': { from: { opacity: '0', transform: 'translateY(6px)' }, to: { opacity: '1', transform: 'none' } },
      },
      animation: { shimmer: 'shimmer 1.4s infinite', 'fade-in': 'fade-in .18s ease-out', 'slide-up': 'slide-up .22s ease-out' },
      maxWidth: { content: '1440px' },
    },
  },
  plugins: [],
};
