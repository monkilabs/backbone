/**
 * Stands in for an app's `_generated/server` in its tests. Each builder hands
 * back the definition it was given, so a test can also call its `handler`, and
 * tags it with the function's kind. The tag is a symbol that cannot be
 * enumerated, so a definition still compares and spreads as what it was.
 */
import { FUNCTION_KIND, type FunctionKind } from './functions.js';

const define =
  (kind: FunctionKind['kind'], visibility: FunctionKind['visibility']) =>
  <Definition extends object>(definition: Definition): Definition =>
    Object.defineProperty(definition, FUNCTION_KIND, { value: { kind, visibility }, configurable: true });

export const query = define('query', 'public');
export const mutation = define('mutation', 'public');
export const action = define('action', 'public');
export const httpAction = define('httpAction', 'public');
export const internalQuery = define('query', 'internal');
export const internalMutation = define('mutation', 'internal');
export const internalAction = define('action', 'internal');
