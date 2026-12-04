/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: {
          DEFAULT: '#F7F5F0',
          deep: '#EFECE4',
          card: '#FDFCF9',
        },
        ink: {
          DEFAULT: '#181A1B',
          muted: '#6B6E70',
          faint: '#9B9890',
        },
        rule: '#E4DFD5',
        indigoSeal: '#1B3B6F',
        vermilion: '#C93B2B',
        pine: '#1F6E52',
        ochre: '#B4690E',
        verbal: '#1B3B6F',
        quantitative: '#C93B2B',
        judgment: '#5B3E96',
        dataAnalysis: '#A15C07',
        commonKnowledge: '#1F6E52',
        political: '#8E2949',
      },
      fontFamily: {
        sans: ['"PingFang SC"', '"Hiragino Sans GB"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        serif: ['"Songti SC"', '"Noto Serif SC"', '"STSong"', '"SimSun"', 'Georgia', 'serif'],
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      keyframes: {
        'slide-up': {
          '0%': { transform: 'translateY(12px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        'fade-in': {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
      },
      animation: {
        'slide-up': 'slide-up 0.24s cubic-bezier(0.16, 1, 0.3, 1)',
        'fade-in': 'fade-in 0.18s ease-out',
      },
    },
  },
  plugins: [],
}
