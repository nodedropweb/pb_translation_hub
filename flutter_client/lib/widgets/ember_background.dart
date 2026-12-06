import 'dart:math' as math;
import 'dart:ui';
import 'package:flutter/material.dart';

/// Animierter Blob-Hintergrund für das Theme „Ember & Slate“ (siehe DESIGN.md).
///
/// Glas hat keine Eigenfarbe — die Stimmung kommt allein von diesen Blobs.
/// Animiert werden ausschließlich Translation + Scale (kein Blur, keine Farbe).
/// Bei `MediaQuery.disableAnimations` (Reduced Motion) stehen die Blobs still.
class EmberBackground extends StatefulWidget {
  const EmberBackground({super.key});

  static const Color base = Color(0xFF100D0A);
  static const Color baseMid = Color(0xFF1C1510);
  static const Color blob1 = Color(0xFFF59E0B);
  static const Color blob2 = Color(0xFFC2410C);
  static const Color blob3 = Color(0xFF78350F);

  @override
  State<EmberBackground> createState() => _EmberBackgroundState();
}

class _EmberBackgroundState extends State<EmberBackground>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 10),
    )..repeat();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.of(context).disableAnimations) {
      _ctrl.stop();
    } else if (!_ctrl.isAnimating) {
      _ctrl.repeat();
    }
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  Widget _blob(double size, Color color, Alignment align, double phase,
      double drift) {
    return AnimatedBuilder(
      animation: _ctrl,
      builder: (context, child) {
        final t = ((_ctrl.value + phase) % 1.0) * 2 * math.pi;
        return Align(
          alignment: align,
          child: Transform.translate(
            offset: Offset(drift * math.sin(t), drift * math.sin(t + 1.57)),
            child: Transform.scale(
              scale: 1.0 + 0.05 * math.sin(t + 0.8),
              child: child,
            ),
          ),
        );
      },
      child: RepaintBoundary(
        child: ImageFiltered(
          imageFilter: ImageFilter.blur(sigmaX: 90, sigmaY: 90),
          child: Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: color.withValues(alpha: 0.55),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [EmberBackground.base, EmberBackground.baseMid],
        ),
      ),
      child: Stack(
        fit: StackFit.expand,
        children: [
          _blob(650, EmberBackground.blob1, const Alignment(-1.1, -1.1), 0.0, 40),
          _blob(450, EmberBackground.blob2, const Alignment(1.1, 1.1), 0.6, 25),
          _blob(350, EmberBackground.blob3, const Alignment(0.1, 0.1), 0.3, 30),
        ],
      ),
    );
  }
}
