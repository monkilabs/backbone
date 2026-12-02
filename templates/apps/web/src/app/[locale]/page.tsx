import { HelloWorld } from '@ui';
import { AuthNav } from '../AuthNav';

export default function HomePage() {
  return (
    <main>
      <h1>{{projectName}}</h1>
      <HelloWorld name="{{projectName}}" />
      <AuthNav />
    </main>
  );
}
