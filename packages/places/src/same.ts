/**
 * Whether two types say the same, for an app that checks its rows with a
 * validator of its own and holds that validator to these types:
 *
 *     const alike: Same<Infer<typeof row>, PlaceRecord<Cafe, Field>> = true;
 *
 * Two types that take each other's values can still differ: one without `gone`
 * takes a row that has it, and is taken where `gone` may be missing. So they are
 * compared once as they are, which tells a field that must be there from one
 * that may be, and once with every field there, which tells a field that is
 * missing. `any` is the same as nothing but `any`.
 */
export type Same<A, B> = [Fits<A, B>, Fits<B, A>, Fits<Whole<A>, Whole<B>>, Fits<Whole<B>, Whole<A>>] extends [true, true, true, true] ? true : false;

type Fits<A, B> = [A] extends [B] ? true : false;

/** With no field that may be missing, however deep, and without the ones that may never be there: a validator has no word for those. */
type Whole<T> = 0 extends 1 & T
  ? Anything
  : T extends Plain
    ? T
    : T extends readonly unknown[]
      ? { [K in keyof T]-?: Whole<T[K]> }
      : T extends object
        ? { [K in keyof T as [Exclude<T[K], undefined>] extends [never] ? never : K]-?: Whole<T[K]> }
        : T;

/** What a string or number is, also one with a brand on it. */
type Plain = string | number | bigint | boolean | symbol | null | undefined;

interface Anything {
  readonly anything: unique symbol;
}
