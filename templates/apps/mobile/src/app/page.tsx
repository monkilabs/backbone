import { IonContent, IonPage } from '@ionic/react';
export default function HomePage() {
  return (
    <IonPage>
      <IonContent><h1>{{projectName}}</h1></IonContent>
    </IonPage>
  );
}
