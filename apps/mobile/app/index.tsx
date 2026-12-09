import { Stack } from 'expo-router';
import { Text, View } from 'react-native';

import { APP_NAME } from '@gocattalog/domain';

export default function HomeScreen() {
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
      <Stack.Screen options={{ title: APP_NAME }} />
      <Text>Monorepo inicializado.</Text>
    </View>
  );
}
