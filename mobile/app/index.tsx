import { Redirect, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Logo } from '../components/Logo';
import { useAuth } from '../lib/auth';
import { backupDiarioSeNecessario } from '../lib/backup';
import { getWorkoutToResume } from '../lib/openWorkout';
import { colors, spacing } from '../lib/theme';

export default function Index() {
  const auth = useAuth();
  const router = useRouter();
  const userId = auth.status === 'authed' ? auth.user.id : null;

  // A busca de atualização (OTA) mora no OtaBanner das abas: checa ao abrir e ao voltar para a frente.

  // Backup diário, silencioso. Só roda com sessão válida e nunca atrapalha o uso:
  // sem rede ou fora do piloto, apenas não acontece.
  useEffect(() => {
    if (auth.status !== 'authed') return;
    backupDiarioSeNecessario().catch((e) => console.warn('backup diário falhou:', e));
  }, [auth.status]);

  // Abriu do zero com um treino na tela (o Android encerrou o app em segundo plano): volta pra
  // ele, com as abas por baixo pra o botão de voltar funcionar.
  useEffect(() => {
    if (userId == null) return;
    let vivo = true;
    getWorkoutToResume(userId).then((w) => {
      if (!vivo) return;
      router.replace('/(tabs)');
      if (w) router.push(`/workout-session/${w.sessionId}?y=${w.scrollY}`);
    });
    return () => {
      vivo = false;
    };
  }, [userId, router]);

  if (auth.status === 'loading' || auth.status === 'authed') {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.bg,
          gap: spacing.lg,
        }}
      >
        <Logo size={112} />
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  // Assinatura caiu: bloqueio total, vale inclusive offline.
  if (auth.status === 'blocked') return <Redirect href="/auth/blocked" />;
  // Só falta de rede há mais de 24h — não é inadimplência.
  if (auth.status === 'needs_reconnect') return <Redirect href="/auth/reconnect" />;
  // Autenticado no servidor, mas sem perfil local neste aparelho.
  if (auth.status === 'needs_profile') return <Redirect href="/auth/register" />;

  return <Redirect href="/auth/login" />;
}
