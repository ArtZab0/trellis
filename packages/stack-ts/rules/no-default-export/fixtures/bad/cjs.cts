declare const module: { exports: unknown };
declare const exports: { default?: unknown };

module.exports = { a: 1 };
exports.default = { b: 2 };
