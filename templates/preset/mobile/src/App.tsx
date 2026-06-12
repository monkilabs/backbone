import { IonApp, IonRouterOutlet } from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { Route } from 'react-router-dom';
import { ConvexAuthProvider } from '@convex-dev/auth/react';
import { ConvexReactClient } from 'convex/react';
import { AppProviders } from './providers';
import Home from './pages/Home';

const convexUrl = (import.meta as { env?: Record<string, string | undefined> }).env?.[
  'VITE_CONVEX_URL'
];
const convex = new ConvexReactClient(convexUrl ?? 'https://placeholder.convex.cloud');

export default function App() {
  return (
    <IonApp>
      <ConvexAuthProvider client={convex}>
        <IonReactRouter>
          <AppProviders>
            <IonRouterOutlet>
              <Route exact path="/" component={Home} />
            </IonRouterOutlet>
          </AppProviders>
        </IonReactRouter>
      </ConvexAuthProvider>
    </IonApp>
  );
}
