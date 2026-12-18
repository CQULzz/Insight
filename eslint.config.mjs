import globals from 'globals';
const rules={
  'no-undef':'error','no-unreachable':'error','no-dupe-keys':'error','no-duplicate-case':'error',
  'no-const-assign':'error','no-func-assign':'error','no-unexpected-multiline':'error',
  'no-self-assign':'error','use-isnan':'error','valid-typeof':'error','no-loss-of-precision':'error'
};
export default [
  {ignores:['dist/**','release/**','build/**','node_modules/**']},
  {files:['main/*.cjs','tests/*.cjs','scripts/*.mjs','cloud/deploy.mjs'],languageOptions:{globals:globals.node},rules},
  {files:['tests/*.cjs'],languageOptions:{globals:{...globals.node,...globals.browser}},rules},
  {files:['cloud/worker.mjs'],languageOptions:{globals:globals.serviceworker},rules},
  {files:['ui/*.jsx'],languageOptions:{globals:globals.browser,parserOptions:{ecmaFeatures:{jsx:true}}},rules}
];
