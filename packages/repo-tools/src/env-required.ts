/**
 * Whether the code can do without a variable, when that can be told from what
 * it does with the value.
 *
 * `true`: it throws when the variable is unset, or takes for granted that it is
 * set (`!`, `as string`). `false`: the absence has an answer of its own, such as
 * a fallback, a switch that stays off or a request that is refused. Anything
 * else stays open: a guess would be worse than none.
 */
import ts from 'typescript';
import { inner, outer } from './env-live.js';
import { returned, type FunctionNode, type Text, type Values } from './env-values.js';

/**
 * `required` and `optional` are answers. `leaves` is one too: the code goes no
 * further without the value, so what it does with it afterwards says nothing.
 */
type Answer = 'required' | 'leaves' | 'optional' | undefined;

/** What the expression is when the variable is unset: nothing, or this truth value. */
type Absent = 'nothing' | boolean;

const SAME_VALUE = /^(trim|trimStart|trimEnd|toLowerCase|toUpperCase|toString|replace|replaceAll|slice|split|normalize)$/;
const TESTS = /^(startsWith|endsWith|includes|match)$/;

export function isRequired(values: Values, access: ts.Node, via: Text['via']): boolean | undefined {
  const seen = new Set<ts.Node>();

  /** What happens to `node`, which is `absent` when the variable is unset. */
  const answer = (node: ts.Node, absent: Absent): Answer => {
    if (seen.has(node)) return undefined;
    seen.add(node);
    // `X!` and `X as string` say that it is there.
    for (let at = node.parent; absent === 'nothing' && at !== outer(node).parent; at = at.parent) {
      if (ts.isNonNullExpression(at) || (ts.isAsExpression(at) && at.type.kind === ts.SyntaxKind.StringKeyword)) return 'required';
    }
    const e = outer(node);
    const { parent } = e;

    if (ts.isBindingElement(node)) {
      if (node.initializer) return isBlank(node.initializer) ? undefined : 'optional';
      return ofVariable(node);
    }
    if (ts.isAwaitExpression(parent)) return answer(parent, absent);
    if (ts.isPropertyAccessExpression(parent) && parent.expression === e) {
      const call = parent.parent;
      if (!ts.isCallExpression(call) || call.expression !== parent) return undefined;
      if (SAME_VALUE.test(parent.name.text)) return answer(call, 'nothing');
      return TESTS.test(parent.name.text) ? answer(call, false) : undefined;
    }
    if (ts.isPrefixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.ExclamationToken ? answer(parent, !truth(absent)) : undefined;
    if (ts.isBinaryExpression(parent)) return ofBinary(parent, e, absent);
    if (ts.isConditionalExpression(parent)) {
      if (parent.condition !== e) return answer(parent, absent);
      const taken = truth(absent) ? parent.whenTrue : parent.whenFalse;
      return isBlank(taken) ? answer(parent, 'nothing') : throws(taken) ? 'required' : 'optional';
    }
    if (ts.isIfStatement(parent) && parent.expression === e) return ofIf(parent, truth(absent));
    if (ts.isVariableDeclaration(parent) && parent.initializer === e && ts.isIdentifier(parent.name)) return ofVariable(parent, absent);
    if (ts.isReturnStatement(parent) || (ts.isArrowFunction(parent) && parent.body === e)) return ofResult(parent, absent);
    if (ts.isCallExpression(parent) && parent.expression !== e) return ofArgument(parent, e as ts.Expression, absent);
    return undefined;
  };

  const ofBinary = (parent: ts.BinaryExpression, e: ts.Node, absent: Absent): Answer => {
    const kind = parent.operatorToken.kind;
    const other = parent.left === e ? parent.right : parent.left;
    if (kind === ts.SyntaxKind.QuestionQuestionEqualsToken || kind === ts.SyntaxKind.BarBarEqualsToken) return parent.left === e ? 'optional' : undefined;
    if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) {
      if (parent.right === e) return answer(parent, absent);
      // `!A || !B`: without A the whole is true. `A || B`: B decides.
      if (typeof absent === 'boolean') return absent ? answer(parent, true) : undefined;
      return isBlank(other) ? answer(parent, 'nothing') : throws(other) ? 'required' : 'optional';
    }
    if (kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      if (truth(absent)) return undefined;
      return parent.right === e ? answer(parent, absent) : (answer(parent, false) ?? 'optional');
    }
    if (/^[=!]==?$/.test(parent.operatorToken.getText())) {
      const equal = parent.operatorToken.getText().startsWith('=');
      // Compared with nothing, or with a value it does not have.
      return answer(parent, isBlank(other) && !ts.isStringLiteral(other) ? equal : !equal);
    }
    return undefined;
  };

  /** What an `if` does when the variable is unset and so its condition is `condition`. */
  const ofIf = (statement: ts.IfStatement, condition: boolean): Answer => {
    const taken = condition ? statement.thenStatement : statement.elseStatement;
    if (taken && throws(taken)) return 'required';
    if (taken && leaves(taken)) return 'leaves';
    if (taken) return collects(taken) ? 'required' : undefined;
    // `if (value) return value; throw …`
    const siblings = ts.isBlock(statement.parent) || ts.isSourceFile(statement.parent) ? statement.parent.statements : undefined;
    const next = siblings?.[siblings.indexOf(statement) + 1];
    return leaves(statement.thenStatement) && next && throws(next) ? 'required' : 'optional';
  };

  /** `missing.push(name)`, and later `if (missing.length > 0) throw`. */
  const collects = (branch: ts.Statement): boolean => {
    const list = firstCall(branch)?.expression;
    if (!list || !ts.isPropertyAccessExpression(list) || list.name.text !== 'push') return false;
    return values.live
      .declarations(list.expression)
      .flatMap((declaration) => values.live.references(declaration))
      .some((reference) => {
        const test = ts.findAncestor(reference, (at) => (ts.isStatement(at) ? 'quit' : ts.isIfStatement(at.parent) && at.parent.expression === at));
        return test !== undefined && throws((test.parent as ts.IfStatement).thenStatement);
      });
  };

  const ofVariable = (declaration: ts.VariableDeclaration | ts.ParameterDeclaration | ts.BindingElement, absent: Absent = 'nothing'): Answer => {
    const uses = values.live.references(declaration).map((reference) => ({ reference, answer: answer(reference, absent) }));
    if (uses.some((use) => use.answer === 'required')) return 'required';
    if (uses.some((use) => use.answer === 'leaves')) return 'leaves';
    const covered = (use: ts.Node) => uses.some(({ reference, answer: found }) => found === 'optional' && isBehind(use, reference));
    if (uses.some(({ reference, answer: found }) => found === undefined && !covered(reference))) return undefined;
    return uses.some((use) => use.answer === 'optional') ? 'optional' : undefined;
  };

  /** The value a function returns, at the calls of it: at the one that gave the name, where one did. */
  const ofResult = (at: ts.Node, absent: Absent): Answer => {
    const fn = ts.findAncestor(at, ts.isFunctionLike) as FunctionNode | undefined;
    if (!fn) return undefined;
    const { calls } = values.calls(fn);
    const known = calls.filter((call) => via.includes(call as ts.CallExpression));
    const answers = (known.length > 0 ? known : calls).map((call) => answer(call, absent));
    if (answers.includes('required')) return 'required';
    return answers.length > 0 && answers.every((found) => found !== undefined) ? 'optional' : undefined;
  };

  const ofArgument = (call: ts.CallExpression, argument: ts.Expression, absent: Absent): Answer => {
    const callee = call.expression.getText();
    if (callee === 'Boolean') return answer(call, truth(absent));
    if (callee === 'String' || callee === 'Number') return undefined;
    const index = call.arguments.indexOf(argument);
    if (/^(assert|invariant|assert\.ok)$/.test(callee) && index === 0) return truth(absent) ? undefined : 'required';
    const answers = values.functions(call.expression).map((fn) => {
      const parameter = fn.parameters[index];
      if (!parameter || !ts.isIdentifier(parameter.name)) return undefined;
      return parameter.initializer && absent === 'nothing' ? 'optional' : ofVariable(parameter, absent);
    });
    if (answers.includes('required')) return 'required';
    return answers.length > 0 && answers.every((found) => found !== undefined) ? 'optional' : undefined;
  };

  const found = answer(access, ts.isBinaryExpression(access) || ts.isCallExpression(access) ? false : 'nothing');
  return found === undefined ? undefined : found === 'required';

  function throws(node: ts.Node): boolean {
    const last = ts.isBlock(node) ? node.statements.at(-1) : node;
    if (!last) return false;
    if (ts.isThrowStatement(last)) return true;
    const call = ts.isExpressionStatement(last) ? last.expression : last;
    if (!ts.isCallExpression(call)) return false;
    if (call.expression.getText() === 'process.exit') return true;
    // `fail('…')`, a function of this repository that does nothing but throw.
    const functions = values.functions(call.expression);
    return functions.length > 0 && functions.every((fn) => fn.body && ts.isBlock(fn.body) && returned(fn).length === 0 && ts.isThrowStatement(fn.body.statements.at(-1) ?? fn));
  }
}

const truth = (absent: Absent): boolean => absent === true;

/** `undefined`, `null` or an empty string: no answer to a missing value, only another form of it. */
function isBlank(expression: ts.Expression): boolean {
  const e = inner(expression);
  return e.kind === ts.SyntaxKind.NullKeyword || ts.isVoidExpression(e) || (ts.isIdentifier(e) && e.text === 'undefined') || (ts.isStringLiteralLike(e) && e.text === '');
}

/** Whether a branch ends the function, or the turn of the loop, it is in. */
function leaves(branch: ts.Statement): boolean {
  const last = ts.isBlock(branch) ? branch.statements.at(-1) : branch;
  return last !== undefined && (ts.isReturnStatement(last) || ts.isBreakOrContinueStatement(last) || ts.isThrowStatement(last));
}

function firstCall(branch: ts.Statement): ts.CallExpression | undefined {
  const first = ts.isBlock(branch) ? branch.statements[0] : branch;
  return first && ts.isExpressionStatement(first) && ts.isCallExpression(first.expression) ? first.expression : undefined;
}

/** Whether `use` runs only when the test that `tested` is part of has found a value. */
function isBehind(use: ts.Node, tested: ts.Node): boolean {
  for (let at = tested; at.parent && !ts.isStatement(at); at = at.parent) {
    const { parent } = at;
    const then =
      ts.isIfStatement(parent) && parent.expression === at
        ? parent.thenStatement
        : ts.isConditionalExpression(parent) && parent.condition === at
          ? parent.whenTrue
          : ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && parent.left === at
            ? parent.right
            : undefined;
    if (then && ts.findAncestor(use, (node) => node === then)) return true;
  }
  return false;
}
