import matplotlib

matplotlib.use('Agg')
import matplotlib.pyplot as plt
import pytest

from tankml.explore import (action_distribution, plot_action_distribution, plot_feature_hist,
                            plot_position_heatmap, quality_report, summary_table)
from tankml.io import load_recording


@pytest.fixture
def rec(fixture_path):
    return load_recording(fixture_path)


def test_summary_table(rec):
    t = summary_table([rec])
    assert len(t) == 1 and t.loc[0, 'Modus'] == 'ffa' and t.loc[0, 'Samples bot'] == len(rec.samples)


def test_action_distribution_sums_to_one(rec):
    for by in ('kind', 'level'):
        d = action_distribution(rec.samples, by)
        assert d.sum(axis=1).tolist() == pytest.approx([1.0] * len(d))
        assert d.shape[1] == 18


def test_quality_report(rec):
    q = quality_report(rec.samples)
    assert {'zeilen', 'nan_werte', 'duplikate', 'idle_anteil', 'samples_pro_partie'} <= q.keys()
    assert q['zeilen'] == len(rec.samples)


def test_plots_run(rec):
    fig, axes = plt.subplots(1, 3)
    plot_action_distribution(rec.samples, axes[0])
    plot_position_heatmap([rec], 'Bot Rookie 1', axes[1])
    plot_feature_hist(rec.samples, 'self_x', 'level', axes[2])
    plt.close(fig)
