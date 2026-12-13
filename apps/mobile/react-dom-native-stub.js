const noop = () => null;
const root = () => ({ render: noop, unmount: noop });
module.exports = {
  version: "19.3.0",
  render: noop,
  hydrate: noop,
  createPortal: noop,
  findDOMNode: noop,
  flushSync: (fn) => (typeof fn === "function" ? fn() : undefined),
  unmountComponentAtNode: () => true,
  createRoot: root,
  hydrateRoot: root,
};
