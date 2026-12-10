import { SPACE_PHOTO_MAX_BYTES, type PhotoUploadIntent, type SpacePhoto } from '@gocattalog/domain';
import { isBusy, uploadPercent, useSpacePhotoUpload } from '@gocattalog/ui/upload';
import * as ImagePicker from 'expo-image-picker';
import { Stack } from 'expo-router';
import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { absoluteUrl, finderErrorOf, trpcMutation } from '../lib/api';
import { nativeCodec, nativeTransport, withSize, type PickedPhoto } from '../lib/native-upload';
import { useSession } from '../lib/session';
import { translator } from '../lib/t';

const t = translator('finder');
const MAX_MB = SPACE_PHOTO_MAX_BYTES / (1024 * 1024);
/** 2,2 MB · 0,04 MB: con dos decimales por debajo de 1 MB (nunca "0.0 MB"). */
const formatMb = (bytes: number) => {
  const mb = bytes / (1024 * 1024);
  return mb.toFixed(mb < 1 ? 2 : 1);
};

const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  quality: 0.9,
  exif: false,
};

/**
 * Finder, paso 1 en iOS y Android (Prompt 11): "Tomar foto" (cámara) o "Subir foto"
 * (galería) → compresión con expo-image-manipulator → URL firmada → PUT con progreso →
 * confirmación → vista previa. Misma máquina de estados que la web.
 */
export default function FinderScreen() {
  const { token } = useSession();
  const [name, setName] = useState('');
  const [permissionDenied, setPermissionDenied] = useState(false);
  const upload = useSpacePhotoUpload<PickedPhoto>({
    api: {
      createUpload: (input) =>
        trpcMutation<PhotoUploadIntent>('finder.createPhotoUpload', input, token).catch(
          (e: unknown) => {
            throw finderErrorOf(e);
          },
        ),
      confirm: (photoId) =>
        trpcMutation<{ photo: SpacePhoto }>('finder.confirmPhotoUpload', { photoId }, token)
          .then((r) => r.photo)
          .catch((e: unknown) => {
            throw finderErrorOf(e);
          }),
    },
    codec: nativeCodec,
    transport: (request, onProgress) =>
      nativeTransport({ ...request, url: absoluteUrl(request.url) }, onProgress),
    project: () => (name.trim() ? { projectName: name.trim() } : {}),
  });
  const { state } = upload;
  const busy = isBusy(state);

  const pick = async (source: 'camera' | 'library') => {
    setPermissionDenied(false);
    const permission =
      source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      setPermissionDenied(true);
      return;
    }
    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync(PICKER_OPTIONS)
        : await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return;
    const photo = await withSize({
      uri: asset.uri,
      name: asset.fileName ?? 'foto.jpg',
      type: asset.mimeType ?? '',
      size: asset.fileSize,
      width: asset.width,
      height: asset.height,
    });
    await upload.select(photo);
  };

  const saveName = () => {
    if (state.status !== 'success' || !name.trim()) return;
    void trpcMutation(
      'finder.renameProject',
      { projectId: state.photo.projectId, name: name.trim() },
      token,
    );
  };

  return (
    <ScrollView contentContainerStyle={styles.screen}>
      <Stack.Screen options={{ title: t('nav') }} />
      <Text style={styles.title}>{t('title')}</Text>
      <Text style={styles.muted}>{t('subtitle')}</Text>

      <Text style={styles.label}>{t('projectName')}</Text>
      <TextInput
        style={styles.input}
        value={name}
        maxLength={120}
        placeholder={t('projectNamePlaceholder')}
        onChangeText={setName}
      />
      <Text style={styles.muted}>{t('projectNameHint')}</Text>

      {state.status === 'success' ? (
        <View style={styles.gap}>
          <Image
            source={{ uri: absoluteUrl(state.photo.viewUrl) }}
            style={styles.preview}
            resizeMode="contain"
            accessibilityLabel={t('previewAlt')}
          />
          <Text>
            {state.photo.width && state.photo.height
              ? t('state.successSize', {
                  width: state.photo.width,
                  height: state.photo.height,
                  sizeMb: formatMb(state.photo.sizeBytes),
                })
              : t('state.success')}
          </Text>
          <Pressable style={styles.secondary} onPress={saveName} accessibilityRole="button">
            <Text>{t('saveName')}</Text>
          </Pressable>
          <Pressable style={styles.secondary} onPress={upload.reset} accessibilityRole="button">
            <Text>{t('replace')}</Text>
          </Pressable>
          <Pressable style={[styles.primary, styles.disabled]} disabled accessibilityRole="button">
            <Text style={styles.primaryText}>{t('continue')}</Text>
          </Pressable>
          <Text style={styles.muted}>{t('continueSoon')}</Text>
        </View>
      ) : (
        <View style={styles.dropzone}>
          {busy ? (
            <View style={styles.gap}>
              <ActivityIndicator size="large" />
              <Text>
                {state.status === 'uploading'
                  ? t('state.uploading', { percent: uploadPercent(state) })
                  : t(`state.${state.status}`)}
              </Text>
              <View
                style={styles.track}
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: 100, now: uploadPercent(state) }}
              >
                <View style={[styles.bar, { width: `${String(uploadPercent(state))}%` }]} />
              </View>
            </View>
          ) : (
            <>
              <Text style={styles.tip}>{t('tip')}</Text>
              <Text style={styles.muted}>{t('hint', { maxMb: MAX_MB })}</Text>
              <Pressable
                style={styles.primary}
                onPress={() => void pick('camera')}
                accessibilityRole="button"
              >
                <Text style={styles.primaryText}>{t('takePhoto')}</Text>
              </Pressable>
              <Pressable
                style={styles.secondary}
                onPress={() => void pick('library')}
                accessibilityRole="button"
              >
                <Text>{t('uploadPhoto')}</Text>
              </Pressable>
            </>
          )}
        </View>
      )}

      {permissionDenied ? <Text style={styles.error}>{t('errors.permissionDenied')}</Text> : null}

      {state.status === 'error' ? (
        <View style={styles.gap} accessibilityRole="alert">
          <Text style={styles.error}>{t(`errors.${state.code}`, { maxMb: MAX_MB })}</Text>
          {state.retryable ? (
            <Pressable
              style={styles.primary}
              onPress={() => void upload.retry()}
              accessibilityRole="button"
            >
              <Text style={styles.primaryText}>{t('retry')}</Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.secondary} onPress={upload.reset} accessibilityRole="button">
            <Text>{t('chooseAnother')}</Text>
          </Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { gap: 12, padding: 20 },
  title: { fontSize: 22, fontWeight: '600' },
  label: { fontWeight: '600' },
  muted: { color: 'gray' },
  input: { borderWidth: 1, borderColor: 'lightgray', borderRadius: 8, padding: 12, fontSize: 16 },
  dropzone: {
    minHeight: 280,
    gap: 14,
    padding: 20,
    alignItems: 'stretch',
    justifyContent: 'center',
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: 'lightgray',
    borderRadius: 16,
  },
  tip: { fontSize: 16, fontWeight: '500', textAlign: 'center' },
  gap: { gap: 10 },
  primary: { backgroundColor: 'black', borderRadius: 10, padding: 16, alignItems: 'center' },
  primaryText: { color: 'white', fontWeight: '600', fontSize: 16 },
  secondary: {
    borderWidth: 1,
    borderColor: 'lightgray',
    borderRadius: 10,
    padding: 14,
    alignItems: 'center',
  },
  disabled: { opacity: 0.4 },
  track: { height: 8, borderRadius: 4, backgroundColor: 'gainsboro', overflow: 'hidden' },
  bar: { height: 8, backgroundColor: 'black' },
  error: { color: 'firebrick' },
  preview: { width: '100%', height: 320, borderRadius: 12, backgroundColor: 'whitesmoke' },
});
