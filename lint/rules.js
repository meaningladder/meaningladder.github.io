// House lint rules. Each one stands for a bug that really shipped in one of the games, so keep this list short:
// add a rule only when a mistake has happened and could happen again.

const STORAGE = new Set(['localStorage', 'sessionStorage']);
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

// Array callbacks run on the spot, so an error in one still lands in the catch around it. Any other callback may run later.
const RUNS_NOW = new Set(['forEach', 'map', 'flatMap', 'filter', 'find', 'some', 'every', 'reduce']);
const runsNow = (fn) => fn.parent.type === 'CallExpression' && fn.parent.arguments.includes(fn) && RUNS_NOW.has(fn.parent.callee.property?.name);

// Is this node inside the `try { … }` part of a try/catch?
function insideTry(node) {
  for (let child = node, up = node.parent; up; child = up, up = up.parent) {
    if (FUNCTIONS.has(child.type) && !runsNow(child)) return false;
    if (up.type === 'TryStatement' && up.block === child && up.handler) return true;
  }
  return false;
}

// Bug: with cookies blocked, merely touching localStorage or sessionStorage throws, and "Leave the room" died halfway.
const storageNeedsTry = {
  meta: { type: 'problem', schema: [], messages: { bare: '{{name}} throws when the browser blocks storage. Use the helpers, or wrap it in try/catch.' } },
  create: (context) => ({
    Identifier(node) {
      if (!STORAGE.has(node.name)) return;
      const { parent } = node;
      if (parent.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand) return;
      if (parent.type === 'MemberExpression' && parent.property === node && !['window', 'globalThis', 'self'].includes(parent.object.name)) return;
      if (!insideTry(node)) context.report({ node, messageId: 'bare', data: { name: node.name } });
    },
  }),
};

// Bug: on weak wifi a request can hang for minutes, and the game hung with it: no error, no Try again.
const fetchNeedsTimeout = {
  meta: { type: 'problem', schema: [], messages: { hang: 'This request can hang for good. Pass a signal: AbortSignal.timeout?.(ms).' } },
  create: (context) => ({
    'CallExpression[callee.name=/^fetch(Fn)?$/]'(node) {
      const options = node.arguments[1];
      if (options && options.type !== 'ObjectExpression') return; // built elsewhere: trust it
      const names = options?.properties.map((p) => (p.type === 'SpreadElement' ? 'signal' : p.key.name ?? p.key.value)) ?? [];
      if (!names.includes('signal')) context.report({ node, messageId: 'hang' });
    },
  }),
};

// Bug: a download that failed once was kept as "the answer", so Try again could never work until a reload.
const noCachedFailure = {
  meta: { type: 'problem', schema: [], messages: { keep: 'If this request fails, the failure is cached and every retry gets it back. Add .catch() that clears it and rethrows.' } },
  create(context) {
    const asyncNames = new Set();
    const waiting = [];
    // Follows a chain like load().then(…).catch(…) and says whether it is a promise nobody guards.
    const risky = (node) => {
      let call = node;
      let promise = false;
      while (call?.type === 'CallExpression') {
        const { callee } = call;
        if (callee.type === 'MemberExpression') {
          if (callee.property.name === 'catch') return false;
          if (callee.property.name === 'then' && call.arguments.length > 1) return false;
          if (callee.property.name === 'then') promise = true;
          call = callee.object;
          continue;
        }
        if (FUNCTIONS.has(callee.type)) return promise || callee.async;
        return promise || callee.name === 'fetch' || asyncNames.has(callee.name);
      }
      return false;
    };
    return {
      'FunctionDeclaration[async=true]'(node) { if (node.id) asyncNames.add(node.id.name); },
      'VariableDeclarator[init.async=true]'(node) { asyncNames.add(node.id.name); },
      'AssignmentExpression[operator="??="], AssignmentExpression[operator="||="]'(node) { waiting.push(node.right); },
      'CallExpression[callee.property.name="set"][arguments.length=2]'(node) { waiting.push(node.arguments[1]); },
      'Program:exit'() { for (const node of waiting) if (risky(node)) context.report({ node, messageId: 'keep' }); },
    };
  },
};

export default { rules: { 'storage-needs-try': storageNeedsTry, 'fetch-needs-timeout': fetchNeedsTimeout, 'no-cached-failure': noCachedFailure } };
