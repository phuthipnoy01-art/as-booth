/** @type {import('tailwindcss').Config} */
export default {
  content: ['./public/**/*.html', './public/js/**/*.js', '!./public/js/vendor/**'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Prompt', '"Leelawadee UI"', '"Noto Sans Thai"', 'Tahoma', 'system-ui', 'sans-serif'],
      },
      colors: {
        // Minimal Korean Photo Studio — โทนชาร์โคล-เทาคลีนแบบ Apple (ขับภาพถ่ายและกรอบให้เด่นที่สุด)
        ink: {
          50: '#fafafa',
          100: '#f4f4f6',
          200: '#e5e5ea',
          300: '#d1d1d9',
          400: '#9e9ea9',
          500: '#71717c',
          600: '#52525c',
          700: '#3a3a43',
          800: '#232329',
          900: '#141418',
          950: '#0a0a0d',
        },
      },
    },
  },
  plugins: [],
};
