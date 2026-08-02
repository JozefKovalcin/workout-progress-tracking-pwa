# UX_FLOWS.md

## Daily logging flow

Goal:
User should save today's core data quickly and confidently.

Primary fields:

* body weight,
* waist,
* calories,
* sleep score,
* readiness score,
* training quality score on training days.

UX requirements:

* show today's target calories/macros clearly,
* show whether today is training/rest day,
* allow switching day type,
* allow copying previous day calories,
* use steppers for frequent numeric edits,
* show missing data/completeness,
* show clear save success/error message.

Success state:

* user knows the day was saved,
* user knows which recorded values are used by the current recommendation,
* user can move to training quickly if today is a training day.

## Rolling recommendation flow

Goal:
User should always see the safest next step supported by the values recorded so far, without waiting for a fixed calendar block.

UX requirements:

* evaluate a rolling window after each saved entry,
* show the exact date range and counts used,
* show data quality as low, medium, or high plus a numeric score,
* show the adaptive TDEE estimate as a range when available,
* label provisional recommendations clearly,
* explain holds caused by low adherence, a recent target change, or a water-weight event,
* require explicit acceptance before changing targets,
* show the engine and configuration version used for the result.

Success state:

* missing data produces a concrete logging next step,
* sufficient data produces an increase, decrease, or hold recommendation,
* the recommendation can be audited later from its stored metrics and versions.

## Training logging flow

Goal:
User should know before saving whether the set is an improvement.

Primary fields:

* exercise,
* weight,
* reps,
* RIR.

UX requirements:

* show selected exercise clearly,
* show previous best and second best top set,
* show live e1RM,
* show live delta versus previous best,
* make PR/new-best state visually obvious,
* after saving, show clear status.

Success states:

* new PR,
* improvement,
* similar performance,
* performance drop,
* not enough comparison data.

## Progress flow

Goal:
User should understand trend direction without overthinking.

Primary views:

* body weight trend,
* waist trend,
* calories/adherence,
* strength trend.

UX requirements:

* important values must be large,
* trend color must reflect meaning,
* charts must have readable labels,
* selected data point should show exact value,
* empty states should explain what data is missing.

## Settings flow

Goal:
User should manage setup without accidental destructive changes.

Settings sections:

* Profile,
* Exercises,
* Training week,
* Data,
* Cloud/demo state.

Profile setup includes:

* training experience,
* optional measured RMR or equation inputs,
* activity factor,
* protein and fat grams per kilogram,
* training-day calorie premium,
* recent creatine or large carbohydrate-change dates.

UX requirements:

* destructive actions require confirmation,
* archived exercises should be understandable,
* export/import actions should explain scope,
* cloud mode should not allow unsafe bulk overwrite unless explicitly designed and tested.
* saving the profile must not silently replace calorie targets; applying the initial estimate requires a separate opt-in.
