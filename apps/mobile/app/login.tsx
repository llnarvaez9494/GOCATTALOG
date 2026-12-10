import { APP_NAME } from '@gocattalog/domain';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { useSession } from '../lib/session';
import { translator } from '../lib/t';

const t = translator('auth');

export default function LoginScreen() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const submit = () => {
    setBusy(true);
    setFailed(false);
    signIn(email.trim(), password)
      .then(() => {
        router.replace('/finder');
      })
      .catch(() => {
        setFailed(true);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: APP_NAME }} />
      <TextInput
        style={styles.input}
        placeholder={t('email')}
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder={t('password')}
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      {failed ? <Text style={styles.error}>{t('invalidCredentials')}</Text> : null}
      <Pressable style={styles.button} onPress={submit} disabled={busy} accessibilityRole="button">
        {busy ? (
          <ActivityIndicator color="white" />
        ) : (
          <Text style={styles.buttonText}>{t('submit')}</Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 12, padding: 24, justifyContent: 'center' },
  input: { borderWidth: 1, borderColor: 'lightgray', borderRadius: 8, padding: 12, fontSize: 16 },
  error: { color: 'firebrick' },
  button: { backgroundColor: 'black', borderRadius: 8, padding: 14, alignItems: 'center' },
  buttonText: { color: 'white', fontWeight: '600', fontSize: 16 },
});
