import './globals.css';
import type { ReactNode } from 'react';
import { IonApp, setupIonicReact } from '@ionic/react';
setupIonicReact();
export default function RootLayout({ children }: { children: ReactNode }) {
  return <IonApp>{children}</IonApp>;
}
