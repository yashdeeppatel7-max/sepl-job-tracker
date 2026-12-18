import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AuthProvider, useAuth } from '../lib/auth';
import { colors } from '../theme';
import { BrandHeaderBackground, Loading } from '../components/ui';
import { View } from 'react-native';

function RootStack() {
  const { loading, session } = useAuth();
  if (loading) return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: colors.bg }}><Loading /></View>;
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.primary },
        headerBackground: BrandHeaderBackground,
        headerTintColor: '#fff',
        headerTitleStyle: { fontWeight: '600' },
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Protected guard={!session}>
        <Stack.Screen name="login" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!!session}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="job/[id]" options={{ title: 'Job' }} />
        <Stack.Screen name="job/new" options={{ title: 'New job' }} />
        <Stack.Screen name="item/[id]" options={{ title: 'Item' }} />
        <Stack.Screen name="invoice/[id]" options={{ title: 'Invoice' }} />
        <Stack.Screen name="invoice/new" options={{ title: 'New invoice' }} />
        <Stack.Screen name="despatch/new" options={{ title: 'Record despatch' }} />
        <Stack.Screen name="bill/new" options={{ title: 'New vendor bill' }} />
        <Stack.Screen name="users" options={{ title: 'Users & roles' }} />
        <Stack.Screen name="import" options={{ title: 'Import from Excel' }} />
        <Stack.Screen name="sheet-check" options={{ title: 'Sheet check' }} />
        <Stack.Screen name="daily-update" options={{ title: 'Daily update' }} />
        <Stack.Screen name="password" options={{ title: 'Change password' }} />
        <Stack.Screen name="pettycash/entry" options={{ title: 'Add expense' }} />
        <Stack.Screen name="pettycash/[id]" options={{ title: 'Expense' }} />
        <Stack.Screen name="pettycash/cash" options={{ title: 'Cash' }} />
        <Stack.Screen name="pettycash/person" options={{ title: 'Person' }} />
        <Stack.Screen name="pettycash/books" options={{ title: 'Petty cash bills' }} />
        <Stack.Screen name="pettycash/settings" options={{ title: 'Low cash warning' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <StatusBar style="light" />
      <RootStack />
    </AuthProvider>
  );
}
