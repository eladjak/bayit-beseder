-- Scope meal_plan.meal_id foreign key to the same household so cross-household
-- meal references are impossible even via direct PostgREST access, and foreign
-- key errors cannot reveal whether a meal UUID exists in another household.

-- Clear any legacy cross-household references before enforcing the composite FK.
UPDATE public.meal_plan mp
SET meal_id = NULL
WHERE meal_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.meals m
    WHERE m.id = mp.meal_id
      AND m.household_id = mp.household_id
  );

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_meals_household_id'
      AND conrelid = 'public.meals'::regclass
  ) THEN
    ALTER TABLE public.meals
      ADD CONSTRAINT uq_meals_household_id UNIQUE (household_id, id);
  END IF;
END $$;

ALTER TABLE public.meal_plan
  DROP CONSTRAINT IF EXISTS meal_plan_meal_id_fkey;

ALTER TABLE public.meal_plan
  DROP CONSTRAINT IF EXISTS meal_plan_household_meal_fkey;

ALTER TABLE public.meal_plan
  ADD CONSTRAINT meal_plan_household_meal_fkey
  FOREIGN KEY (household_id, meal_id)
  REFERENCES public.meals(household_id, id)
  ON DELETE SET NULL (meal_id);
