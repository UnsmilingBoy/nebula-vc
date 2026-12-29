/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      borderColor: {
        DEFAULT: 'var(--border)',
      },
      colors: {
        bg: 'var(--bg)',
        surface: 'var(--surface)',
        raised: 'var(--raised)',
        border: 'var(--border)',
        ink: 'var(--text)',
        muted: 'var(--muted)',
        accent: 'var(--accent)',
        'on-accent': 'var(--on-accent)',
        speaking: 'var(--speaking)',
        danger: 'var(--danger)',
      },
      fontFamily: {
        sans: ['Geist Sans', 'Inter', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        xs: ['12px', { lineHeight: '16px' }],
        sm: ['13px', { lineHeight: '18px' }],
        base: ['14px', { lineHeight: '20px' }],
        lg: ['18px', { lineHeight: '26px' }],
      },
      borderRadius: {
        control: '12px',
        panel: '20px',
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(58,154,108,.32), 0 0 32px rgba(58,154,108,.14)',
        float: '0 20px 60px rgba(0,0,0,.55)',
      },
      transitionDuration: {
        150: '150ms',
      },
    },
  },
  plugins: [],
};
