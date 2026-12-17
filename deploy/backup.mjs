import {DatabaseSync,backup} from 'node:sqlite'
const db=new DatabaseSync('/data/chief.sqlite',{readOnly:true})
const filename='/data/backup-'+Date.now()+'.sqlite'
try {await backup(db,filename);console.log(filename)}finally{db.close()}
