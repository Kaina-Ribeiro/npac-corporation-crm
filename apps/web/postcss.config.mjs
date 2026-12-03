import hoverParado from './postcss-hover-parado.mjs';

export default {
  // O nosso depois do Tailwind, para alcançar também as classes `hover:` que ele gera.
  plugins: [['@tailwindcss/postcss', {}], hoverParado()],
};
