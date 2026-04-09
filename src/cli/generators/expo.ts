import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateExpo(
  projectName: string,
  outDir: string,
  _options: CliOptions,
): Promise<void> {
  const mobileDir = join(outDir, 'apps', 'mobile');
  const srcDir = join(mobileDir, 'src');
  await mkdir(srcDir, { recursive: true });

  // Expo SDK 52 compatibility matrix — versions must stay aligned:
  // expo ~52.0.0, expo-router ~4.0.0, react ^18.3.0, react-native 0.76.x
  await writeFile(
    join(mobileDir, 'package.json'),
    JSON.stringify(
      {
        name: `@${projectName}/mobile`,
        version: '0.1.0',
        private: true,
        main: 'expo-router/entry',
        scripts: {
          start: 'expo start',
          android: 'expo start --android',
          ios: 'expo start --ios',
          web: 'expo start --web',
        },
        dependencies: {
          expo: '~52.0.0',
          'expo-router': '~4.0.0',
          'expo-status-bar': '~2.0.0',
          react: '^18.3.0',
          'react-native': '0.76.0',
          'react-native-safe-area-context': '~5.0.0',
          'react-native-screens': '~4.4.0',
        },
        devDependencies: {
          '@types/react': '^18.3.0',
          typescript: '^5.0.0',
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(mobileDir, 'app.json'),
    JSON.stringify(
      {
        expo: {
          name: projectName,
          slug: projectName,
          version: '1.0.0',
          scheme: projectName,
          platforms: ['ios', 'android'],
          newArchEnabled: true,
          web: { bundler: 'metro' },
          plugins: ['expo-router'],
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(mobileDir, 'tsconfig.json'),
    JSON.stringify(
      {
        extends: 'expo/tsconfig.base',
        compilerOptions: {
          strict: true,
        },
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  await writeFile(
    join(srcDir, 'index.tsx'),
    `import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';

export default function App() {
  return (
    <View style={styles.container}>
      <Text>Welcome to ${projectName}</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
`,
    'utf8',
  );
}
