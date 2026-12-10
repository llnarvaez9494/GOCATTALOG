import { Redirect } from 'expo-router';

import { useSession } from '../lib/session';

/** Con sesión → Finder; sin sesión → iniciar sesión. */
export default function HomeScreen() {
  const { token } = useSession();
  return <Redirect href={token ? '/finder' : '/login'} />;
}
