import pandas as pd

df = pd.read_csv('cleaned_data/all_cities_with_aqi.csv')

for city in ['Delhi', 'Kolkata', 'Jalore', 'Nagapattinam']:
    cdf = df[df['city']==city]
    print(f'{city}: {len(cdf)} rows')
    print(f'  Date: {cdf["date"].min()} to {cdf["date"].max()}')
    print(f'  PM2.5: mean={cdf["pm25"].mean():.1f}, median={cdf["pm25"].median():.1f}')
    print(f'  PM10: mean={cdf["pm10"].mean():.1f}')
    print(f'  AQI: mean={cdf["aqi"].mean():.1f}')
    print(f'  Categories: {cdf["aqi_category"].value_counts().to_dict()}')
    print(f'  Dominant: {cdf["dominant_pollutant"].value_counts().to_dict()}')
    print()

# Seasonal analysis
print("=== SEASONAL ANALYSIS ===")
for city in ['Delhi', 'Kolkata', 'Jalore', 'Nagapattinam']:
    cdf = df[df['city']==city]
    print(f'\n{city} by season:')
    print(cdf.groupby('season')['pm25'].agg(['mean', 'median', 'count']).round(1))

# Monthly analysis
print("\n=== MONTHLY ANALYSIS (PM2.5) ===")
print(df.groupby(['city', 'month'])['pm25'].mean().unstack().round(1))

# Correlation
print("\n=== CORRELATIONS ===")
corr_cols = ['pm25', 'pm10', 'no2', 'so2', 'co', 'o3', 'rh', 'ws', 'temp', 'aqi']
print(df[corr_cols].corr().round(2))