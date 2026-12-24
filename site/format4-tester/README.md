# Format 4 opening test (trial)

One page that opens the same tables from two saved files (a plain one and a smaller one) and times each. Start, wait, Copy results. Nothing is sent anywhere.

This is a trial version of LFCP format 4. Files made by it may not open in later versions.

- `app/`: the trial reader and writer. `f4.wasm` is built from `f4.c` by `build.sh`. `zstd-full.wasm` is the same file the Workbench already ships.
- `data/`: energy and CO2 from [Our World in Data](https://github.com/owid) (CC BY 4.0), NFL plays from [nflverse](https://github.com/nflverse/nflverse-data) (CC BY 4.0), Covid counts from [The New York Times](https://github.com/nytimes/covid-19-data) (non-commercial use only, with credit), taxi rides from the [New York City Taxi and Limousine Commission](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page), saved as `.f4d` files. The data keeps its own license; the MIT license here covers the code only.
