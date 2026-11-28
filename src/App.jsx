import { useState } from 'react';
import { useAuth } from './hooks/useAuth';
import LoginScreen from './screens/LoginScreen';
import HouseholdSetupScreen from './screens/HouseholdSetupScreen';
import HomeScreen from './screens/HomeScreen';
import CalendarScreen from './screens/CalendarScreen';
import FamiliesScreen from './screens/FamiliesScreen';
import PlantDetailScreen from './screens/PlantDetailScreen';
import DashboardScreen from './screens/DashboardScreen';
import BottomNav from './components/BottomNav';
import { useBackGuard } from './hooks/useBackGuard';
import { useDashboardMode } from './hooks/useDashboardMode';

export default function App() {
  const { user, household, loading } = useAuth();
  const { dashboard, canDashboard, setMode } = useDashboardMode(!!user && !!household);
  const [tab, setTab] = useState('plants');
  const [selectedPlant, setSelectedPlant] = useState(null);

  // Android back gesture: leave the plant, or fall back to the Plants tab,
  // rather than closing the app outright.
  useBackGuard(!!selectedPlant, () => setSelectedPlant(null));
  useBackGuard(!selectedPlant && tab !== 'plants', () => setTab('plants'));

  if (loading) {
    return (
      <div style={{
        minHeight: '100dvh', background: '#0f1f0f',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}>
        <div style={{ textAlign: 'center', color: '#a8c5a0' }}>
          <div style={{ fontSize: '48px', marginBottom: '16px' }}>🌿</div>
          <p style={{ margin: 0 }}>Loading...</p>
        </div>
      </div>
    );
  }

  if (!user) return <LoginScreen />;
  if (!household) return <HouseholdSetupScreen user={user} />;

  // Wide landscape screens (the wall tablet) get the dashboard instead of the tabs
  if (dashboard) return <DashboardScreen user={user} household={household} onOpenApp={() => setMode('app')} />;

  if (selectedPlant) return (
    <PlantDetailScreen
      plant={selectedPlant}
      user={user}
      household={household}
      onBack={() => setSelectedPlant(null)}
      onPlantUpdate={setSelectedPlant}
      onSelectPlant={setSelectedPlant}
    />
  );

  return (
    <>
      {tab === 'plants' ? (
        <HomeScreen
          user={user}
          household={household}
          onSelectPlant={setSelectedPlant}
          onOpenDashboard={canDashboard ? () => setMode('dashboard') : undefined}
        />
      ) : tab === 'calendar' ? (
        <CalendarScreen
          user={user}
          household={household}
          onSelectPlant={setSelectedPlant}
        />
      ) : (
        <FamiliesScreen
          user={user}
          household={household}
          onSelectPlant={setSelectedPlant}
        />
      )}
      <BottomNav current={tab} onNavigate={setTab} />
    </>
  );
}
