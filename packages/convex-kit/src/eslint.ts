const CONVEX_ERROR = "NewExpression:matches([callee.name='ConvexError'], [callee.property.name='ConvexError'])";

/**
 * For ESLint's `no-restricted-syntax`: a `ConvexError` must carry a code, or a
 * client can only match on its English message. As data, because a later
 * config block replaces the rule's whole list: spread it into the app's own.
 *
 *   'no-restricted-syntax': ['error', ...codedErrorSyntax, …]
 */
export const codedErrorSyntax: ReadonlyArray<{ selector: string; message: string }> = [
  {
    selector: `${CONVEX_ERROR}:not([arguments.0.type='ObjectExpression'])`,
    message: "Throw ConvexError({ code: 'WhatWentWrong', message: '…' }): the client translates from the code, and the message is for logs.",
  },
  {
    selector: `${CONVEX_ERROR} > ObjectExpression:not(:has(> Property:matches([key.name='code'], [key.value='code'])))`,
    message: 'Give this ConvexError a `code`: the client translates from it.',
  },
];
