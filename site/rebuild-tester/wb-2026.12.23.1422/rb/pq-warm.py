import pyarrow as pa, pyarrow.parquet as pq, datetime, sys, base64, os
n=int(sys.argv[2]) if len(sys.argv)>2 else 20000
nul=lambda i: i%7==3
words=['alpha','bravo','charlie','delta','echo','foxtrot','golf','hotel','india','juliet','kilo','lima']
cols={
 'ip': [None if nul(i) else (i%256)*3 for i in range(n)],
 'id': [None if nul(i) else (i*13)%40 for i in range(n)],
 'fp': [None if nul(i) else (i%128)*0.25 for i in range(n)],
 'fd': [None if nul(i) else (i%9)*1.5 for i in range(n)],
 'td': [None if nul(i) else words[i%12] for i in range(n)],
 'tp': [None if nul(i) else words[i%12]+str(i%97) for i in range(n)],
 'b':  [None if nul(i) else i%3==0 for i in range(n)],
 'ts': [None if nul(i) else datetime.datetime(2020,1,1)+datetime.timedelta(seconds=(i%200)*61) for i in range(n)],
 'dt': [None if nul(i) else datetime.date(2020,1,1)+datetime.timedelta(days=i%90) for i in range(n)],
}
t=pa.table({k:v for k,v in cols.items()})
t=t.set_column(t.schema.get_field_index('ts'),'ts',t['ts'].cast(pa.timestamp('ms')))
comp={k:'zstd' for k in cols}; comp.update({'fp':'snappy','b':'snappy'})
if os.environ.get('NOCOMP'): comp='none'   # (Dec 23 PM) practice file with no squeezed pages: no zstd or snappy memory in the helpers

pq.write_table(t,sys.argv[1],compression=comp,use_dictionary=['id','fd','td','b','dt'],data_page_size=64*1024,write_statistics=False,compression_level=None if comp=='none' else {'ip':19,'tp':19,'ts':19,'id':19,'fd':19,'td':19,'dt':19})
b=open(sys.argv[1],'rb').read(); print(len(b), len(base64.b64encode(b)))
m=pq.ParquetFile(sys.argv[1]).metadata
for c in range(m.row_group(0).num_columns): cc=m.row_group(0).column(c); print(cc.path_in_schema,cc.compression,cc.encodings,cc.total_compressed_size)
