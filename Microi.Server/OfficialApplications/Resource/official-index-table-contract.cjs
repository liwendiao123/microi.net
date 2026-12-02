// 安装器与官方发布控制面使用同一段声明式 DDL 解析代码。回归逐字校验两个 V8 副本。
function readDeclarativePackageDdl(sql, declaredTableName, normalizeInnoDbStorageSuffix) {
    sql=String(sql||'');if(!sql.trim()||sql.length>2097152)throw new Error('应用包DDL为空或超过有界长度');
    var tokens=[],i=0,ended=false;
    function token(kind,value){if(ended)throw new Error('应用包DDL禁止多语句');tokens.push({Kind:kind,Value:value,Upper:value.toUpperCase()});}
    while(i<sql.length){
        var c=sql.charAt(i),n=sql.charAt(i+1);
        if(/\s/.test(c)){i++;continue;}
        if(c==='-'&&n==='-'){i+=2;while(i<sql.length&&sql.charAt(i)!=='\n'&&sql.charAt(i)!=='\r')i++;continue;}
        if(c==='#'){while(i<sql.length&&sql.charAt(i)!=='\n'&&sql.charAt(i)!=='\r')i++;continue;}
        if(c==='/'&&n==='*'){
            if(sql.charAt(i+2)==='!'||sql.charAt(i+2)==='+'||(/^m!$/i).test(sql.substring(i+2,i+4)))throw new Error('应用包DDL禁止可执行注释和提示');
            var close=sql.indexOf('*/',i+2);if(close<0)throw new Error('应用包DDL注释未闭合');
            if(sql.substring(i+2,close).indexOf('/*')>=0)throw new Error('应用包DDL禁止歧义嵌套注释');i=close+2;continue;
        }
        if(c===';'){if(ended)throw new Error('应用包DDL禁止多语句');ended=true;i++;continue;}
        if(c==="'"||c==='"'||c==='`'||c==='['){
            var quote=c==='['?']':c,kind=c==="'"?'string':'identifier',value='',closed=false;i++;
            while(i<sql.length){var q=sql.charAt(i++);
                if(q==='\\')throw new Error('应用包DDL拒绝反斜杠引号歧义；字符串请使用标准重复引号');
                if(q===quote){if(sql.charAt(i)===quote){value+=quote;i++;continue;}closed=true;break;}value+=q;
            }
            if(!closed)throw new Error('应用包DDL引号未闭合');token(kind,value);continue;
        }
        var word=/^[A-Za-z_][A-Za-z0-9_$]*/.exec(sql.substring(i));
        if(word){token('word',word[0]);i+=word[0].length;continue;}
        var number=/^\d+(?:\.\d+)?/.exec(sql.substring(i));
        if(number){token('number',number[0]);i+=number[0].length;continue;}
        if('(),.=+-'.indexOf(c)>=0){token('symbol',c);i++;continue;}
        throw new Error('应用包DDL包含不支持的语法字符');
    }
    var at=0;
    function wordIs(pos,value){return tokens[pos]&&tokens[pos].Kind==='word'&&tokens[pos].Upper===value;}
    function take(value){if(!wordIs(at,value))throw new Error('应用包DDL仅支持声明式CREATE/ALTER列/INDEX');at++;}
    function identifier(){var t=tokens[at++];if(!t||(t.Kind!=='word'&&t.Kind!=='identifier')||!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(t.Value))throw new Error('应用包DDL目标标识符无效');return t.Value;}
    var kind='',table='',index='';
    if(wordIs(at,'CREATE')){
        at++;
        if(wordIs(at,'TABLE')){at++;if(wordIs(at,'IF')){take('IF');take('NOT');take('EXISTS');}table=identifier();kind='table';}
        else{if(wordIs(at,'UNIQUE'))at++;take('INDEX');index=identifier();take('ON');table=identifier();kind='index';}
    }else if(wordIs(at,'ALTER')){
        at++;take('TABLE');table=identifier();kind='alter';
        if(!['ADD','MODIFY','ALTER','DROP'].some(function(w){return wordIs(at,w);}))throw new Error('应用包ALTER仅支持列或索引声明');
        if(wordIs(at,'DROP')&&!wordIs(at+1,'COLUMN')&&!wordIs(at+1,'INDEX')&&!wordIs(at+1,'CONSTRAINT'))throw new Error('应用包ALTER DROP仅支持列或索引约束');
        if(wordIs(at,'ADD')){var a=at+1;if(wordIs(a,'UNIQUE'))a++;if(wordIs(a,'INDEX')||wordIs(a,'KEY')){at=a+1;index=identifier();kind='index';}}
    }else throw new Error('应用包DDL禁止DML、动态执行和未知声明');
    if(String(declaredTableName||'').toLowerCase()!==table.toLowerCase())throw new Error('应用包DDL真实目标与TableName不一致');
    if(!tokens[at]||(kind!=='alter'&&tokens[at].Value!=='('))throw new Error('应用包DDL必须包含结构定义，不能从查询创建数据');
    var depth=0,outerClosed=-1;
    for(var j=at;j<tokens.length;j++){
        var t=tokens[j];
        if(t.Kind==='symbol'&&t.Value==='(')depth++;
        if(t.Kind==='symbol'&&t.Value===')'){depth--;if(depth<0)throw new Error('应用包DDL括号无效');if(depth===0&&outerClosed<0)outerClosed=j;}
        if(t.Kind!=='word')continue;
        if(['SELECT','INSERT','REPLACE','MERGE','TRUNCATE','EXEC','EXECUTE','CALL','GRANT','REVOKE','INTO','LOAD','DUMPFILE','OUTFILE','PREPARE','DEALLOCATE','DO','HANDLER','RENAME','AS','GO','BEGIN','END'].indexOf(t.Upper)>=0)throw new Error('应用包DDL禁止DML、动态执行和非声明式表达式');
        if((t.Upper==='UPDATE'||t.Upper==='DELETE')&&!(wordIs(j-1,'ON')&&['CURRENT_TIMESTAMP','CASCADE','RESTRICT','NO','SET'].some(function(w){return wordIs(j+1,w);})))throw new Error('应用包DDL禁止数据更新');
        if(t.Upper==='SET'&&!wordIs(j-1,'CHARACTER')&&!wordIs(j-1,'DELETE')&&!wordIs(j-1,'UPDATE'))throw new Error('应用包DDL禁止会话或动态赋值');
    }
    if(depth!==0||(kind!=='alter'&&outerClosed<0))throw new Error('应用包DDL结构括号未闭合');
    // CREATE TABLE尾部仅接受已发行的声明式存储/字符集/注释选项；拒绝AS SELECT/第二块。
    if(kind==='table')for(var tail=outerClosed+1;tail<tokens.length;tail++){
        var option=tokens[tail];if(option.Kind==='string'||option.Kind==='number'||option.Value==='=')continue;
        if(option.Kind!=='word'||!/^(ENGINE|INNODB|MYISAM|DEFAULT|CHARSET|CHARACTER|SET|COLLATE|ROW_FORMAT|DYNAMIC|COMPACT|COMPRESSED|REDUNDANT|COMMENT|AUTO_INCREMENT|UTF8[A-Z0-9_]*|LATIN1[A-Z0-9_]*)$/.test(option.Upper))throw new Error('应用包CREATE尾部包含未支持选项');
    }
    if(kind==='index'&&outerClosed!==tokens.length-1)throw new Error('应用包INDEX尾部包含未支持语法');
    // Use the already validated token model, never a global SQL replacement:
    // comments/default string literals may themselves contain ROW_FORMAT text.
    if (normalizeInnoDbStorageSuffix === true) {
        if (kind !== 'table') return null;
        var options = tokens.slice(outerClosed + 1), engine = '', formatFound = false;
        for (var optionIndex = 0; optionIndex < options.length; optionIndex++) {
            var currentOption = options[optionIndex];
            if (currentOption.Kind !== 'word') continue;
            var valueIndex = optionIndex + 1;
            if (options[valueIndex] && options[valueIndex].Value === '=') valueIndex++;
            var optionValue = options[valueIndex];
            if (currentOption.Upper === 'ENGINE' && optionValue) engine = optionValue.Upper;
            if (currentOption.Upper === 'ROW_FORMAT' && optionValue) {
                formatFound = true;
                if (/^(COMPACT|REDUNDANT|DEFAULT)$/.test(optionValue.Upper)) {
                    optionValue.Value = 'DYNAMIC'; optionValue.Upper = 'DYNAMIC';
                }
            }
        }
        if (engine !== 'INNODB') return null;
        if (!formatFound) options.push({Kind:'word',Value:'ROW_FORMAT'}, {Kind:'symbol',Value:'='}, {Kind:'word',Value:'DYNAMIC'});
        return options.map(function(option) {
            return option.Kind === 'string' ? "'" + option.Value.replace(/'/g, "''") + "'" : option.Value;
        }).join(' ');
    }
    return {Kind:kind,TableName:table,IndexName:index};
}

// 官方完整包要能在缺表租户独立安装。先遍历完整声明集合，再核对索引，
// 允许历史包把索引排在建表之前，也不要求仅含物理结构的表有表单元数据。
function validateOfficialIndexTableDependencies(name, model) {
    var statements = model.DDLStatements || [];
    var tables = Object.create(null);
    var indexes = [];
    for (var i = 0; i < statements.length; i++) {
        var row = statements[i];
        var object = readDeclarativePackageDdl(row.DDL, row.TableName);
        var table = object.TableName.toLowerCase();
        if (object.Kind === 'table') {
            if (tables[table]) throw new Error(name + ' 中 ' + table + ' 的建表声明重复');
            tables[table] = true;
        } else if (object.Kind === 'index') {
            indexes.push(object);
        }
    }
    for (var j = 0; j < indexes.length; j++) {
        var index = indexes[j];
        if (!tables[index.TableName.toLowerCase()]) {
            throw new Error(name + ' 中 ' + index.TableName + ' 缺少建表声明，无法安装索引 ' + index.IndexName);
        }
    }
}

module.exports = { readDeclarativePackageDdl, validateOfficialIndexTableDependencies };
