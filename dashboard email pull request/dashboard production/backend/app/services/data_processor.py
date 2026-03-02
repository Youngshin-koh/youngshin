import os
import pandas as pd
from typing import Dict, Any

# Adjust path if your “data/input” folder is elsewhere
BASE_INPUT_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), '..', '..', 'data', 'input')
)

def load_input_files() -> pd.DataFrame:
    """
    Scan every subfolder in BASE_INPUT_DIR (e.g. 'Apr-25', 'May-25'),
    read all .xlsx/.xls files, add a 'Month' column, and concatenate.
    """
    frames = []
    for month_folder in sorted(os.listdir(BASE_INPUT_DIR)):
        folder_path = os.path.join(BASE_INPUT_DIR, month_folder)
        if not os.path.isdir(folder_path):
            continue

        for fname in os.listdir(folder_path):
            if fname.lower().endswith(('.xls', '.xlsx')):
                fp = os.path.join(folder_path, fname)
                df = pd.read_excel(fp)
                df['Month'] = month_folder
                frames.append(df)

    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, ignore_index=True)


def summarize_violations(df: pd.DataFrame) -> Dict[str, Any]:
    """
    From the combined DataFrame, build:
      - top_sites:   {site: count, ...}
      - by_type:     {violation_type: count, ...}
      - monthly_trend: {'Date': [...], 'Count': [...]}
    """
    # Ensure we have a datetime column for grouping
    if 'Date' in df.columns:
        df['Date'] = pd.to_datetime(df['Date'], errors='coerce')

    summary: Dict[str, Any] = {}

    # 1) Top 10 sites by total violations
    if 'Site' in df.columns:
        top_sites = df['Site'].value_counts().head(10)
        summary['top_sites'] = top_sites.to_dict()
    else:
        summary['top_sites'] = {}

    # 2) Counts by violation type
    if 'ViolationType' in df.columns:
        by_type = df['ViolationType'].value_counts()
        summary['by_type'] = by_type.to_dict()
    else:
        summary['by_type'] = {}

    # 3) Monthly trend (group by end-of-month)
    if 'Date' in df.columns and not df['Date'].isna().all():
        monthly = df.groupby(pd.Grouper(key='Date', freq='M')).size()
        # Convert to lists so it's JSON-serializable
        trend = monthly.rename('Count').reset_index()
        summary['monthly_trend'] = {
            'Date': trend['Date'].dt.strftime('%Y-%m-%d').tolist(),
            'Count': trend['Count'].tolist()
        }
    else:
        summary['monthly_trend'] = {'Date': [], 'Count': []}

    return summary


def load_summary() -> Dict[str, Any]:
    """
    Public function your router will call.
    """
    df = load_input_files()
    if df.empty:
        return {}
    return summarize_violations(df)
