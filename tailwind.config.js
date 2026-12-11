/** @type {import('tailwindcss').Config} */
export default {
  content: ['./public/**/*.html', './public/js/**/*.js', '!./public/js/vendor/**'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Prompt', '"Leelawadee UI"', '"Noto Sans Thai"', 'Tahoma', 'system-ui', 'sans-serif'],
      },
      colors: {
        // โทนเทาอมม่วง (ใช้แทน slate ให้ทั้งระบบเป็นโทนชมพู-ม่วง)
        ink: {
          50: '#fbf7fd',
          100: '#f5eef9',
          200: '#eadcf1',
          300: '#d6c1e2',
          400: '#b499c4',
          500: '#8f72a1',
          600: '#6f5482',
          700: '#563f66',
          800: '#3d2b4a',
          900: '#281a33',
          950: '#160b1f',
        },
      },
    },
  },
  plugins: [],
};
