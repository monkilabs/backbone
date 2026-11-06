// This file intentionally marks __tests__/ as a "nested component" directory
// so the Convex bundler skips it during deployment.
//
// Convex walks convex/ recursively and only skips subdirectories that contain
// a convex.config.ts. Without this file, any file here whose name has exactly
// one dot (e.g. mocks/auth_server.ts) would be bundled and cause a runtime
// error because jest globals are not available in the Convex runtime.
