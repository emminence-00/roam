-- Removes the legacy research domain (scout signals, trend patterns, growth
-- experiments, experiment metrics, reflector lessons, angle scores and the
-- chat thread). Roam now runs on campaigns -> assets -> creatives ->
-- creative_metrics, and the agent canvas streams its own conversation.
--
-- The tables are dropped, not renamed: nothing in the app reads them anymore
-- and keeping them around only makes the schema harder to reason about.

drop table if exists messages;
drop table if exists angle_scores;
drop table if exists lessons;
drop table if exists metrics;
drop table if exists experiments;
drop table if exists patterns;
drop table if exists signals;
