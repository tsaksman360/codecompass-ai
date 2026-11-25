ALTER TABLE learner_skills
  ADD COLUMN inferred_proficiency_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN inferred_confidence_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN inferred_evidence_count INT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN demonstrated_proficiency_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN demonstrated_confidence_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN demonstrated_evidence_count INT UNSIGNED NOT NULL DEFAULT 0;

UPDATE learner_skills
SET inferred_proficiency_score = proficiency_score,
    inferred_confidence_score = confidence_score,
    inferred_evidence_count = evidence_count
WHERE evidence_count > 0 AND inferred_evidence_count = 0;

ALTER TABLE learner_concepts
  ADD COLUMN inferred_proficiency_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN inferred_evidence_count INT UNSIGNED NOT NULL DEFAULT 0,
  ADD COLUMN demonstrated_proficiency_score DECIMAL(5,2) NOT NULL DEFAULT 0,
  ADD COLUMN demonstrated_evidence_count INT UNSIGNED NOT NULL DEFAULT 0;

ALTER TABLE learner_dashboard_metrics
  ADD COLUMN demonstrated_progress DECIMAL(5,2) NOT NULL DEFAULT 0;
