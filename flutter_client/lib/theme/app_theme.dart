import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import '../providers/theme_provider.dart';

class ThemeAttributes {
  final Color bgSidebar;
  final Color bgCard;
  final Color bgInput;
  final Color textMain;
  final Color textMuted;
  final Color borderMain;
  final Color brand600;
  final Color brand700;
  final Color overlayColor;
  final double glassBlur;
  final Brightness brightness;

  ThemeAttributes({
    required this.bgSidebar,
    required this.bgCard,
    required this.bgInput,
    required this.textMain,
    required this.textMuted,
    required this.borderMain,
    required this.brand600,
    required this.brand700,
    required this.overlayColor,
    required this.glassBlur,
    required this.brightness,
  });

  /// Text/icon colour for content placed on [brand600] (buttons, chips).
  /// Picks white or near-black, whichever reaches the higher WCAG contrast,
  /// so every theme keeps >= 4.5:1 for labels on primary actions.
  Color get onBrand {
    final lum = brand600.computeLuminance();
    final withWhite = 1.05 / (lum + 0.05);
    final withBlack = (lum + 0.05) / 0.05;
    return withWhite >= withBlack ? Colors.white : const Color(0xFF0B0B0F);
  }
}

class AppTheme {
  static final Map<String, ThemeAttributes> themes = {
    'dark': ThemeAttributes(
      bgSidebar: const Color(0xBF0F1114),
      bgCard: const Color(0xA6191C20),
      bgInput: const Color(0x660A0A0B),
      textMain: Colors.white,
      textMuted: const Color(0xB3FFFFFF),
      borderMain: const Color(0x26FFFFFF),
      brand600: const Color(0xFF8B5CF6),
      brand700: const Color(0xFF7C3AED),
      overlayColor: const Color(0x80000000),
      glassBlur: 20.0,
      brightness: Brightness.dark,
    ),
    'glassy': ThemeAttributes(
      bgSidebar: const Color(0xD912285F),
      bgCard: const Color(0x33006AA9),
      bgInput: const Color(0x8012285F),
      textMain: Colors.white,
      textMuted: const Color(0xCCCEEDF9),
      borderMain: const Color(0x66009CDE),
      brand600: const Color(0xFF009CDE),
      brand700: const Color(0xFF006AA9),
      overlayColor: const Color(0x6612285F),
      glassBlur: 20.0,
      brightness: Brightness.dark,
    ),
    'nature': ThemeAttributes(
      bgSidebar: const Color(0x99050A05),
      bgCard: const Color(0x73000000),
      bgInput: const Color(0x80000000),
      textMain: Colors.white,
      textMuted: const Color(0xC0FFFFFF),
      borderMain: const Color(0x33FFFFFF),
      brand600: const Color(0xFF10B981),
      brand700: const Color(0xFF047857),
      overlayColor: const Color(0x59000000),
      glassBlur: 24.0,
      brightness: Brightness.dark,
    ),
    'liquid': ThemeAttributes(
      bgSidebar: const Color(0xCC070A14),
      bgCard: const Color(0xB30F172A),
      bgInput: const Color(0x66070A14),
      textMain: const Color(0xFFF8FAFC),
      textMuted: const Color(0xFF94A3B8),
      borderMain: const Color(0x4038BDF8),
      brand600: const Color(0xFF0EA5E9),
      brand700: const Color(0xFF0284C7),
      overlayColor: const Color(0x73060A14),
      glassBlur: 24.0,
      brightness: Brightness.dark,
    ),
    'pearl': ThemeAttributes(
      // Weiß-Lavendel — inspiriert vom Clean-SaaS-Design mit festem Hintergrund
      // overlayColor ist 100 % deckend → Hintergrundbild vollständig versteckt
      bgSidebar:    const Color(0xFFFCFAFF), // nahezu weißes Lavendel — opake Sidebar
      bgCard:       const Color(0xFFFFFFFF), // reines Weiß — „Papier"-Karten
      bgInput:      const Color(0xFFF0ECFB), // zartes Lavendel für Eingabefelder
      textMain:     const Color(0xFF1C1A2E), // tiefes Indigo-Anthrazit
      textMuted:    const Color(0xFF6B6A8E), // mittleres Lila-Grau
      borderMain:   const Color(0xFFE2DCF8), // weiches Lavendel-Border
      brand600:     const Color(0xFF5B4BB8), // Lila, WCAG AA mit weißem Text (6.7:1)
      brand700:     const Color(0xFF4C3DA3), // tieferes Lila
      overlayColor: const Color(0xFFECE8F9), // 100 % deckend → Lavender-Festfarbe
      glassBlur:    1.0,  // minimaler Blur → flacher, cleaner Look wie im Referenz-Design
      brightness:   Brightness.light,
    ),
    'stage': ThemeAttributes(
      // Dunkles Smaragd-Teal — inspiriert vom Concert/Event-App-Design
      bgSidebar:    const Color(0xF00C2222), // 94 % dunkles Teal — klare Sidebar
      bgCard:       const Color(0xCC0F2A28), // 80 % dunkles Teal-Card
      bgInput:      const Color(0xFF091A1A), // solides sehr dunkles Teal für Inputs
      textMain:     Colors.white,
      textMuted:    const Color(0xFF7AA09C), // gedecktes Teal-Grau
      borderMain:   const Color(0x3326504A), // 20 % Teal-Border
      brand600:     const Color(0xFFF58620), // warmes Orange — Haupt-Akzent
      brand700:     const Color(0xFFD97010), // tieferes Orange
      overlayColor: const Color(0xCC0B1E1C), // 80 % dunkles Teal-Overlay
      glassBlur:    20.0,
      brightness:   Brightness.dark,
    ),
    'ember': ThemeAttributes(
      // Ember & Slate (Glassmorphism, siehe DESIGN.md): Glasflächen sind IMMER
      // weiß-neutral (rgba 255,255,255,N). Die Farbe kommt vom animierten
      // Blob-Hintergrund (EmberBackground), nie vom Glas selbst.
      bgSidebar:    const Color(0x0FFFFFFF), // 6 %  — Nav/Sidebar
      bgCard:       const Color(0x14FFFFFF), // 8 %  — Glass-Fill
      bgInput:      const Color(0x0FFFFFFF), // 6 %  — Inputs
      textMain:     const Color(0xF2FFF8F0), // warmes Off-White, nie reines Weiß
      textMuted:    const Color(0x99FFEBD2), // Text-Secondary 60 %
      borderMain:   const Color(0x1FFFFFFF), // Glass-Border 12 %
      brand600:     const Color(0xFFF59E0B), // Amber — nur CTAs / aktive Zustände
      brand700:     const Color(0xFFC2410C), // Sienna
      overlayColor: const Color(0x00000000), // kein Overlay — Blobs sind das Design
      glassBlur:    20.0,
      brightness:   Brightness.dark,
    ),
  };

  static ThemeAttributes getAttributes(String themeId) {
    return themes[themeId] ?? themes['glassy']!;
  }

  static ThemeData getTheme(ThemeState state) {
    final attrs = getAttributes(state.themeId);
    
    // Choose font family
    TextTheme baseTextTheme;
    if (state.fontStyle == 'outfit') {
      baseTextTheme = GoogleFonts.outfitTextTheme(
        ThemeData(brightness: attrs.brightness).textTheme,
      );
    } else if (state.fontStyle == 'sora') {
      baseTextTheme = GoogleFonts.soraTextTheme(
        ThemeData(brightness: attrs.brightness).textTheme,
      );
    } else if (state.themeId == 'ember') {
      // DESIGN.md: Outfit für Überschriften, DM Sans für Fließtext.
      final body = GoogleFonts.dmSansTextTheme(
        ThemeData(brightness: attrs.brightness).textTheme,
      );
      final head = GoogleFonts.outfitTextTheme(
        ThemeData(brightness: attrs.brightness).textTheme,
      );
      baseTextTheme = body.copyWith(
        displayLarge: head.displayLarge,
        displayMedium: head.displayMedium,
        displaySmall: head.displaySmall,
        headlineLarge: head.headlineLarge,
        headlineMedium: head.headlineMedium,
        headlineSmall: head.headlineSmall,
        titleLarge: head.titleLarge,
      );
    } else {
      baseTextTheme = GoogleFonts.interTextTheme(
        ThemeData(brightness: attrs.brightness).textTheme,
      );
    }

    // Apply scale for Large UI if toggled
    if (state.largeUi) {
      baseTextTheme = baseTextTheme.copyWith(
        displayLarge: baseTextTheme.displayLarge?.copyWith(fontSize: 64),
        displayMedium: baseTextTheme.displayMedium?.copyWith(fontSize: 48),
        displaySmall: baseTextTheme.displaySmall?.copyWith(fontSize: 36),
        headlineLarge: baseTextTheme.headlineLarge?.copyWith(fontSize: 32),
        headlineMedium: baseTextTheme.headlineMedium?.copyWith(fontSize: 28),
        headlineSmall: baseTextTheme.headlineSmall?.copyWith(fontSize: 24),
        titleLarge: baseTextTheme.titleLarge?.copyWith(fontSize: 22),
        titleMedium: baseTextTheme.titleMedium?.copyWith(fontSize: 18),
        titleSmall: baseTextTheme.titleSmall?.copyWith(fontSize: 16),
        bodyLarge: baseTextTheme.bodyLarge?.copyWith(fontSize: 18),
        bodyMedium: baseTextTheme.bodyMedium?.copyWith(fontSize: 16),
        bodySmall: baseTextTheme.bodySmall?.copyWith(fontSize: 14),
        labelLarge: baseTextTheme.labelLarge?.copyWith(fontSize: 16),
        labelMedium: baseTextTheme.labelMedium?.copyWith(fontSize: 14),
        labelSmall: baseTextTheme.labelSmall?.copyWith(fontSize: 12),
      );
    }

    // DESIGN.md: Buttons sind Pills (999) im Ember-Theme.
    final double btnRadius = state.themeId == 'ember' ? 999.0 : 12.0;

    return ThemeData(
      brightness: attrs.brightness,
      primaryColor: attrs.brand600,
      scaffoldBackgroundColor: Colors.transparent,
      colorScheme: ColorScheme(
        brightness: attrs.brightness,
        primary: attrs.brand600,
        onPrimary: attrs.onBrand,
        secondary: attrs.brand700,
        onSecondary: Colors.white,
        error: attrs.brightness == Brightness.dark
            ? const Color(0xFFFF6B6B)
            : const Color(0xFFB3261E),
        onError: attrs.brightness == Brightness.dark ? Colors.black : Colors.white,
        surface: attrs.bgCard,
        onSurface: attrs.textMain,
      ),
      cardTheme: CardThemeData(
        color: attrs.bgCard,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(color: attrs.borderMain, width: 1),
        ),
      ),
      textTheme: baseTextTheme.copyWith(
        bodyLarge: baseTextTheme.bodyLarge?.copyWith(color: attrs.textMain),
        bodyMedium: baseTextTheme.bodyMedium?.copyWith(color: attrs.textMain),
        labelLarge: baseTextTheme.labelLarge?.copyWith(color: attrs.textMuted),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: attrs.bgInput,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: attrs.borderMain),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: attrs.borderMain),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: BorderSide(color: attrs.brand600, width: 2),
        ),
        labelStyle: TextStyle(color: attrs.textMuted),
      ),
      // Touch targets >= 48dp, visible focus ring for keyboard users.
      visualDensity: VisualDensity.standard,
      materialTapTargetSize: MaterialTapTargetSize.padded,
      focusColor: attrs.brand600.withValues(alpha: 0.28),
      hoverColor: attrs.brand600.withValues(alpha: 0.12),
      splashFactory: InkRipple.splashFactory,
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: attrs.brand600,
          foregroundColor: attrs.onBrand,
          elevation: 0,
          minimumSize: const Size(48, 48),
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 16),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(btnRadius),
          ),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: attrs.brand600,
          foregroundColor: attrs.onBrand,
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(btnRadius),
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: attrs.textMain,
          minimumSize: const Size(48, 48),
          side: BorderSide(color: attrs.borderMain),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(btnRadius),
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: attrs.textMain,
          minimumSize: const Size(48, 48),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(btnRadius),
          ),
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(
          foregroundColor: attrs.textMain,
          minimumSize: const Size(48, 48),
          tapTargetSize: MaterialTapTargetSize.padded,
        ),
      ),
      tooltipTheme: TooltipThemeData(
        waitDuration: const Duration(milliseconds: 500),
        textStyle: TextStyle(color: attrs.textMain, fontSize: 13),
        decoration: BoxDecoration(
          color: attrs.brightness == Brightness.dark
              ? const Color(0xF2111318)
              : const Color(0xFFFFFFFF),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: attrs.borderMain),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: attrs.brightness == Brightness.dark
            ? const Color(0xFF1B1E24)
            : const Color(0xFF1C1A2E),
        contentTextStyle: const TextStyle(color: Colors.white, fontSize: 14),
        actionTextColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: attrs.brightness == Brightness.dark
            ? const Color(0xFF14171B)
            : attrs.bgCard,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: BorderSide(color: attrs.borderMain),
        ),
      ),
    );
  }

  // Backwards compatibility getter
  static ThemeData get darkTheme {
    return getTheme(ThemeState(
      themeId: 'dark',
      fontStyle: 'inter',
      confettiEnabled: true,
      largeUi: false,
      autoAutop: false,
    ));
  }
}
