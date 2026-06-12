import { IonContent, IonPage } from '@ionic/react';
import { SignInScreen } from '{{scope}}/features';

// Thin shell: the same SignInScreen the web app renders, here inside Ionic
// chrome with the mobile adapters from ../providers.tsx.
export default function Home() {
  return (
    <IonPage>
      <IonContent>
        <SignInScreen />
      </IonContent>
    </IonPage>
  );
}
