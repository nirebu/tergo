import pkg from '../package.json' with { type: 'json' }

// Only incompatible changes to messages or shared state require a protocol bump.
export const VERSION = {
  protocol: 1,
  release: pkg.version,
  build: typeof __BUILD_ID__ === 'undefined' ? 'source' : __BUILD_ID__,
}
