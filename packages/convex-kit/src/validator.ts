/**
 * A validator that `v` built, by its shape. Convex's own `GenericValidator` does
 * not take the validators of a real `defineSchema`: their methods are typed to
 * their own fields.
 */
export type ValidatorLike = { readonly kind: string; readonly isOptional?: string };

/** What the kinds that have parts carry. Which of them, `kind` says. */
export type ValidatorParts = ValidatorLike & {
  /** Of an id. */
  tableName: string;
  /** Of an array. */
  element: ValidatorLike;
  /** Of a record. */
  key: ValidatorLike;
  /** Of a record; the constant itself, of a literal. */
  value: ValidatorLike;
  /** Of an object. */
  fields: Record<string, ValidatorLike>;
  /** Of a union. */
  members: ValidatorLike[];
};
