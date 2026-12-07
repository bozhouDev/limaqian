/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: {
          50: '#FAF9F7',
          100: '#F6F5F2',
          200: '#ECEAE4',
          300: '#DFDCD4',
        },
        ink: {
          900: '#111827',
          700: '#374151',
          500: '#6B7280',
          400: '#9CA3AF',
        },
        accent: {
          DEFAULT: '#1E3A8A',
          hover: '#172D6B',
          soft: '#EEF2FF',
          border: '#C7D2FE',
        },
        pen: {
          black: '#000000',
          blue: '#0B3D91',
        },
      },
      fontFamily: {
        sans: [
          '"Noto Sans SC"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '-apple-system',
          'BlinkMacSystemFont',
          'sans-serif',
        ],
        serif: [
          '"Noto Serif SC"',
          '"Songti SC"',
          '"STSong"',
          'Georgia',
          'serif',
        ],
        mono: [
          '"JetBrains Mono"',
          '"SF Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'monospace',
        ],
      },
      boxShadow: {
        sheet: '0 1px 2px rgba(17, 24, 39, 0.05), 0 8px 24px -6px rgba(17, 24, 39, 0.08)',
        card: '0 1px 3px rgba(17, 24, 39, 0.04), 0 4px 12px -4px rgba(17, 24, 39, 0.05)',
        float: '0 4px 16px -2px rgba(17, 24, 39, 0.12), 0 1px 3px rgba(17, 24, 39, 0.06)',
      },
      keyframes: {
        'field-pulse': {
          '0%, 100%': { boxShadow: '0 0 0 0 rgba(30, 58, 138, 0.55)' },
          '50%': { boxShadow: '0 0 0 10px rgba(30, 58, 138, 0)' },
        },
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'field-pulse': 'field-pulse 0.7s ease-out 2',
        'fade-up': 'fade-up 0.35s cubic-bezier(0.16, 1, 0.3, 1) forwards',
      },
    },
  },
  plugins: [],
};
