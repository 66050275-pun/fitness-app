/**
 * Daily targets that follow the saved profile: goal, weekly pace and activity level.
 * Recalculated whenever the goal or activity level is saved, so the tracked calories
 * never lag behind the goal. Pure, and it never guesses a missing measurement.
 */
import type { NutritionGoals, UserProfile } from '../types/index.ts';
import { NutritionPlanError, NutritionPlanService } from '../services/nutritionPlanService.ts';
import { calculateAge, calculateMacroTargets, estimateBasalEnergy, estimateMaintenanceCalories, resolveCalculationSex } from './goalCalculations.ts';
import { getObjective, getOnboardingWaterTarget } from './onboardingGoals.ts';

/** About 7,700 kcal per kg, spread over a week. */
const DAILY_KCAL_PER_WEEKLY_KG = 1100;

export type ProfileTargetIssue = 'missing_profile' | 'plan_does_not_fit';
export type ProfileTargets =
  | { goals: Partial<NutritionGoals> & { calorieTarget: number }; maintenance: number; adjustment: number }
  | { issue: ProfileTargetIssue };

const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** Signed daily difference from maintenance for a standard goal. */
function standardAdjustment(profile: UserProfile): number {
  const type = profile.weightGoalType;
  // Setup stores its own surplus or deficit as a precise rate, so it comes out unchanged here.
  const paced = Math.abs(profile.weeklyGoalRateKg ?? 0) * DAILY_KCAL_PER_WEEKLY_KG;
  if (type === 'gain') return paced || 250;
  if (type === 'lose') return -(paced || 400);
  if (type === 'maintain') return 0;
  return getObjective(profile.primaryObjective ?? null)?.calorieAdjustment ?? 0;
}

export function calculateProfileTargets(profile: UserProfile): ProfileTargets {
  const weight = profile.currentWeightKg;
  const height = profile.heightCm;
  const age = calculateAge(profile.dateOfBirth) ?? profile.ageYears;
  const sex = resolveCalculationSex(profile.biologicalSex);
  if (!within(weight, 30, 250) || !within(height, 100, 250) || !within(age, 15, 100) || !sex || !profile.activityLevel)
    return { issue: 'missing_profile' };
  const maintenance = estimateMaintenanceCalories(estimateBasalEnergy(weight, height, age, sex), profile.activityLevel);
  if (maintenance === null) return { issue: 'missing_profile' };
  const result = (calories: number, rest: Partial<NutritionGoals>): ProfileTargets => ({
    goals: { calorieTarget: calories, ...rest },
    maintenance: Math.round(maintenance), adjustment: calories - Math.round(maintenance),
  });
  const program = profile.dietProgram;

  if (program === 'mini_cut' || program === 'lean_bulk') {
    try {
      const calories = Math.min(10000, program === 'mini_cut'
        ? NutritionPlanService.calculateMiniCutCalories(maintenance, sex)
        : NutritionPlanService.calculateLeanBulkCalories(maintenance, 'intermediate').calorieTarget);
      if (program === 'mini_cut' ? calories >= maintenance : calories <= maintenance) return { issue: 'plan_does_not_fit' };
      const macros = program === 'mini_cut' ? NutritionPlanService.calculateMiniCutMacros(calories, weight)
        : NutritionPlanService.calculateLeanBulkMacros(calories, weight);
      return result(calories, { proteinTarget: macros.proteinGrams, carbsTarget: macros.carbsGrams,
        fatTarget: macros.fatGrams, waterTarget: getOnboardingWaterTarget(weight, program)! });
    } catch (error: unknown) {
      if (error instanceof NutritionPlanError) return { issue: 'plan_does_not_fit' };
      throw error;
    }
  }

  const adjustment = standardAdjustment(profile);
  const floor = sex === 'female' ? 1200 : 1500;
  // A cut stops at the planning floor, without ever going above maintenance because of it.
  const wanted = adjustment < 0 ? Math.max(maintenance + adjustment, Math.min(floor, maintenance)) : maintenance + adjustment;
  const calories = Math.round(Math.min(10000, Math.max(800, wanted)));
  const macros = calculateMacroTargets(calories);
  return result(calories, { proteinTarget: macros.protein, carbsTarget: macros.carbs, fatTarget: macros.fat });
}
