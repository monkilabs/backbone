'use client';

import { useFlag } from '@unleash/nextjs/client';

export function Flag({ name }) {
  return <b>{`${name} is ${useFlag(name) ? 'on' : 'off'}`}</b>;
}
