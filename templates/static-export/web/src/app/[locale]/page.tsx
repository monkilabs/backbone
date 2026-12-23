import { setRequestLocale } from 'next-intl/server';
import { HelloWorld } from '@ui';

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  // Before anything that reads a message: without it the page can't be built ahead of time.
  setRequestLocale((await params).locale);
  return (
    <main>
      <h1>{{projectName}}</h1>
      <HelloWorld name="{{projectName}}" />
    </main>
  );
}
