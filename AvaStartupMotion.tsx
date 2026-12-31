import React, { useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, StyleSheet, View } from 'react-native';
import type { ActiveLayoutPalette } from './AvaTheme';

const logo = require('./assets/avatun-logo.png');
const DURATION_MS = 1000;
const ORBIT = 164;
const MARK = 104;

// One native clock, in milliseconds. The first and last frames are identical
// so waiting for the OS motion preference never flashes a blank screen.
function makeMotion(clock: Animated.Value) {
  return {
    mark: clock.interpolate({
      inputRange:  [0, 80, 160, 240, 320, 420, 520, 600, 680, 800, 900, 1000],
      outputRange: [1, .993, .977, .970, .979, 1, 1.022, 1.030, 1.026, 1.012, 1.003, 1],
    }),
    orbit: clock.interpolate({
      inputRange:  [0, 100, 240, 420, 600, 760, 900, 1000],
      outputRange: [.86, .87, .92, .99, 1.04, 1.09, 1.16, 1.20],
    }),
    visibility: clock.interpolate({
      inputRange:  [0, 60, 160, 240, 600, 720, 880, 1000],
      outputRange: [0, .08, .74, 1, 1, .82, .22, 0],
    }),
    turn: clock.interpolate({
      inputRange: [0, 100, 240, 420, 600, 760, 900, 1000],
      outputRange: ['-58deg', '-52deg', '-25deg', '30deg', '93deg', '135deg', '154deg', '158deg'],
    }),
  };
}

// Mount as the last child of the full-screen startup gate. Only the gate
// decides when to reveal the globe. This component never loops or dismisses.
export default function AvaStartupMotion({ palette }: { palette: ActiveLayoutPalette }) {
  const [clock] = useState(() => new Animated.Value(0));
  const motion = useMemo(() => makeMotion(clock), [clock]);

  useEffect(() => {
    let disposed = false;
    let settled = false;
    let animation: Animated.CompositeAnimation | undefined;

    function settle() {
      if (disposed || settled) return;
      settled = true;
      animation?.stop();
      clock.setValue(DURATION_MS);
    }

    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', enabled => {
      if (enabled) settle();
    });

    // A preference change while the initial read is pending takes precedence.
    // Once settled, disabling Reduce Motion must not replay the entrance.
    AccessibilityInfo.isReduceMotionEnabled().then(enabled => {
      if (disposed || settled) return;
      if (enabled) return settle();
      animation = Animated.timing(clock, {
        toValue: DURATION_MS,
        duration: DURATION_MS,
        easing: Easing.linear,
        useNativeDriver: true,
        isInteraction: false,
      });
      animation.start();
    }, settle);

    return () => {
      disposed = true;
      subscription.remove();
      animation?.stop();
    };
  }, [clock]);

  return (
    <View style={[styles.cover, { backgroundColor: palette.page }]}>
      <Animated.View
        accessible={false}
        pointerEvents="none"
        style={[
          styles.orbit,
          {
            opacity: motion.visibility,
            transform: [{ scale: motion.orbit }, { rotate: motion.turn }],
          },
        ]}
      >
        <View style={[styles.track, { borderColor: palette.accent }]} />
        <View style={[styles.leading, { backgroundColor: palette.accent }]} />
        <View style={[styles.trailing, { backgroundColor: palette.accent }]} />
      </Animated.View>
      <Animated.View style={{ transform: [{ scale: motion.mark }] }}>
        <Image
          source={logo}
          style={styles.logo}
          resizeMode="contain"
          fadeDuration={0}
          accessible
          accessibilityLabel="AvaRoute"
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  orbit: {
    position: 'absolute',
    alignItems: 'center',
    width: ORBIT,
    height: ORBIT,
  },
  track: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: ORBIT / 2,
    borderWidth: 1,
    opacity: .20,
  },
  leading: { position: 'absolute', top: -3, width: 7, height: 7, borderRadius: 4 },
  trailing: { position: 'absolute', bottom: -2, width: 5, height: 5, borderRadius: 3, opacity: .60 },
  logo: { width: MARK, height: MARK },
});
