import { IonContent, IonPage } from '@ionic/react';
import { HelloWorld } from '@ui';

export default function Home() {
  return (
    <IonPage>
      <IonContent>
        <h1>{{projectName}}</h1>
        <HelloWorld name="{{projectName}}" />
        <nav>
          <a href="/sign-in">
            Sign In
          </a>
          <a href="/sign-up">
            Sign Up
          </a>
        </nav>
      </IonContent>
    </IonPage>
  );
}
