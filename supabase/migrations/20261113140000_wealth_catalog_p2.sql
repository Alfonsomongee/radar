-- Major crypto quotes come from Yahoo (EUR, daily, 5+ years) so history covers more than CoinGecko's 365-day free tier.
update public.pf_instruments set price_source = 'yahoo', price_symbol = 'BTC-EUR' where kind = 'cripto' and ticker = 'BTC';
update public.pf_instruments set price_source = 'yahoo', price_symbol = 'ETH-EUR' where kind = 'cripto' and ticker = 'ETH';
