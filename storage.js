// Data storage utilities using chrome.storage.local

class LeetCodeStorage {
  static SETTINGS_KEY = 'interviewer_settings';
  static INTERVIEW_KEY = 'interview_sessions';

  static DEFAULT_SETTINGS = {
    interviewTimerWarning: true,
    interviewTimerMinutes: 45,
    // API keys
    openrouterApiKey: '',
    groqApiKey: '',
    inworldApiKey: '',
    // Pavlok settings
    pavlokApiToken: '',
    pavlokEnabled: false,
    pavlokMaxZap: 3,
    pavlokIntensityMultiplier: 1
  };

  // ==================== SETTINGS ====================

  static async getSettings() {
    try {
      const result = await chrome.storage.local.get([this.SETTINGS_KEY]);
      return { ...this.DEFAULT_SETTINGS, ...(result[this.SETTINGS_KEY] || {}) };
    } catch (error) {
      console.error('Error getting settings:', error);
      return { ...this.DEFAULT_SETTINGS };
    }
  }

  static async updateSettings(partialSettings) {
    try {
      const current = await this.getSettings();
      const next = { ...current, ...(partialSettings || {}) };
      await chrome.storage.local.set({ [this.SETTINGS_KEY]: next });
      return next;
    } catch (error) {
      console.error('Error updating settings:', error);
      return null;
    }
  }

  // ==================== INTERVIEW SESSION STORAGE ====================

  static async getInterviewSessions() {
    try {
      const result = await chrome.storage.local.get([this.INTERVIEW_KEY]);
      return result[this.INTERVIEW_KEY] || [];
    } catch (error) {
      console.error('Error getting interview sessions:', error);
      return [];
    }
  }

  static async saveInterviewSession(session) {
    try {
      const sessions = await this.getInterviewSessions();
      sessions.push({
        id: Date.now().toString(),
        date: Utils.getCurrentDate(),
        timestamp: new Date().toISOString(),
        ...session
      });
      await chrome.storage.local.set({ [this.INTERVIEW_KEY]: sessions });

      // Update weakness profile
      await this.updateWeaknessProfile(session.grade);

      return true;
    } catch (error) {
      console.error('Error saving interview session:', error);
      return false;
    }
  }

  static async getInterviewSession(id) {
    const sessions = await this.getInterviewSessions();
    return sessions.find(s => s.id === id) || null;
  }

  static async getInterviewSessionsForProblem(slug) {
    const sessions = await this.getInterviewSessions();
    return sessions.filter(s => s.problemSlug === slug);
  }

  // ==================== WEAKNESS PROFILE ====================

  static async getWeaknessProfile() {
    try {
      const result = await chrome.storage.local.get(['weakness_profile']);
      return result['weakness_profile'] || {
        problemUnderstanding: { scores: [], avgScore: 0, trend: 'stable' },
        communication: { scores: [], avgScore: 0, trend: 'stable' },
        codeQuality: { scores: [], avgScore: 0, trend: 'stable' },
        timeComplexity: { scores: [], avgScore: 0, trend: 'stable' },
        spaceComplexity: { scores: [], avgScore: 0, trend: 'stable' }
      };
    } catch (error) {
      console.error('Error getting weakness profile:', error);
      return null;
    }
  }

  static async updateWeaknessProfile(grade) {
    if (!grade || !grade.categories) return;

    try {
      const profile = await this.getWeaknessProfile();
      const categories = ['problemUnderstanding', 'communication', 'codeQuality', 'timeComplexity', 'spaceComplexity'];

      categories.forEach(cat => {
        if (grade.categories[cat]) {
          profile[cat].scores.push(grade.categories[cat].score);
          // Keep only last 20 scores
          if (profile[cat].scores.length > 20) {
            profile[cat].scores = profile[cat].scores.slice(-20);
          }
          // Calculate average
          profile[cat].avgScore = profile[cat].scores.reduce((a, b) => a + b, 0) / profile[cat].scores.length;
          // Calculate trend (compare last 5 to previous 5)
          if (profile[cat].scores.length >= 10) {
            const recent = profile[cat].scores.slice(-5).reduce((a, b) => a + b, 0) / 5;
            const previous = profile[cat].scores.slice(-10, -5).reduce((a, b) => a + b, 0) / 5;
            if (recent > previous + 0.5) profile[cat].trend = 'improving';
            else if (recent < previous - 0.5) profile[cat].trend = 'declining';
            else profile[cat].trend = 'stable';
          }
        }
      });

      await chrome.storage.local.set({ 'weakness_profile': profile });
      return profile;
    } catch (error) {
      console.error('Error updating weakness profile:', error);
      return null;
    }
  }

  // ==================== INTERVIEW STATISTICS ====================

  static async getInterviewStats() {
    const sessions = await this.getInterviewSessions();

    if (sessions.length === 0) {
      return {
        totalInterviews: 0,
        averageScore: 0,
        verdictBreakdown: {},
        recentTrend: 'none'
      };
    }

    const scores = sessions.map(s => s.grade?.finalScore || 0).filter(s => s > 0);
    const avgScore = scores.length > 0 ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;

    // Verdict breakdown
    const verdictBreakdown = {};
    sessions.forEach(s => {
      const verdict = s.grade?.verdict || 'UNKNOWN';
      verdictBreakdown[verdict] = (verdictBreakdown[verdict] || 0) + 1;
    });

    // Recent trend (last 5 vs previous 5)
    let recentTrend = 'stable';
    if (scores.length >= 10) {
      const recent = scores.slice(-5).reduce((a, b) => a + b, 0) / 5;
      const previous = scores.slice(-10, -5).reduce((a, b) => a + b, 0) / 5;
      if (recent > previous + 0.5) recentTrend = 'improving';
      else if (recent < previous - 0.5) recentTrend = 'declining';
    }

    return {
      totalInterviews: sessions.length,
      averageScore: Math.round(avgScore * 10) / 10,
      verdictBreakdown,
      recentTrend
    };
  }

  // ==================== DATA EXPORT/IMPORT ====================

  static async exportData() {
    try {
      const result = await chrome.storage.local.get(null);
      return {
        version: '1.0.0',
        exportedAt: new Date().toISOString(),
        data: {
          [this.SETTINGS_KEY]: result[this.SETTINGS_KEY] || {},
          [this.INTERVIEW_KEY]: result[this.INTERVIEW_KEY] || [],
          weakness_profile: result.weakness_profile || {}
        }
      };
    } catch (error) {
      console.error('Error exporting data:', error);
      return null;
    }
  }

  static async importData(backup) {
    try {
      if (!backup || !backup.data) {
        throw new Error('Invalid backup format');
      }

      const dataToSet = {};

      if (backup.data[this.SETTINGS_KEY]) {
        dataToSet[this.SETTINGS_KEY] = backup.data[this.SETTINGS_KEY];
      }
      if (backup.data[this.INTERVIEW_KEY]) {
        dataToSet[this.INTERVIEW_KEY] = backup.data[this.INTERVIEW_KEY];
      }
      if (backup.data.weakness_profile) {
        dataToSet.weakness_profile = backup.data.weakness_profile;
      }

      await chrome.storage.local.set(dataToSet);
      return true;
    } catch (error) {
      console.error('Error importing data:', error);
      return false;
    }
  }
}
