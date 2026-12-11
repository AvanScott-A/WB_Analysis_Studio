"""Inference for independent biological replicates in the expression chart."""

from itertools import combinations
from math import sqrt

import numpy as np
from scipy import stats


METHODS = {"welch":"Welch t 检验（未配对）","one_way":"单因素 ANOVA","two_way":"双因素 ANOVA"}


def inference(expression, settings):
    method = settings.get("test","welch")
    result = dict(method=method,label=METHODS.get(method,""),effects=[],comparisons=[],notes=[])
    if method=="none":
        return result
    try:
        if method not in METHODS:
            raise ValueError("请选择支持的统计方法。")
        samples = expression["samples"]
        names = [group["group"] for group in expression["groups"]]
        groups = {name:np.asarray([s["value"] for s in samples if s["group"]==name],dtype=float) for name in names}
        if len(groups)<2 or any(len(values)<2 for values in groups.values()):
            raise ValueError("至少需要两个组别，且每个参与组至少需要两个独立生物学重复。")
        if any(not np.isfinite(values).all() for values in groups.values()):
            raise ValueError("归一化数据中含有非有限数值。")
        if not any(np.var(values)>0 for values in groups.values()):
            raise ValueError("所有组的组内方差为零，无法估计误差项。")
        if method=="welch":
            if len(groups)!=2:
                raise ValueError("Welch t 检验需要恰好两组。请用实验组和对照组筛选，或选择方差分析。")
            first,second = names
            a,b = groups[first],groups[second]
            test = stats.ttest_ind(a,b,equal_var=False)
            ci = test.confidence_interval()
            result["comparisons"] = [comparison(first,second,a,b,test.pvalue,ci.low,ci.high)]
            result["effects"] = [dict(name="组间差异",statistic=float(test.statistic),df=float(test.df),p=float(test.pvalue))]
        elif method=="one_way":
            values = list(groups.values())
            test = stats.f_oneway(*values)
            grand = np.concatenate(values).mean()
            between = sum(len(group)*(group.mean()-grand)**2 for group in values)
            total = sum(np.square(group-grand).sum() for group in values)
            result["effects"] = [dict(name="组别",statistic=float(test.statistic),df=len(groups)-1,
                                      df_error=len(samples)-len(groups),p=float(test.pvalue),effect_size=float(between/total))]
            pairwise = stats.tukey_hsd(*values)
            ci = pairwise.confidence_interval()
            result["comparisons"] = [comparison(names[i],names[j],values[i],values[j],
                pairwise.pvalue[i,j],ci.low[i,j],ci.high[i,j]) for i,j in combinations(range(len(names)),2)]
            result["adjustment"] = "Tukey–Kramer"
        else:
            result.update(factorial(groups,settings))
        result["notes"].extend(assumption_notes(groups,method!="welch"))
    except ValueError as error:
        result["notes"].append(str(error))
    return result


def comparison(first,second,a,b,p,low,high):
    return dict(first=first,second=second,difference=float(a.mean()-b.mean()),p=float(p),
                ci_low=float(low),ci_high=float(high),n_first=len(a),n_second=len(b))


def assumption_notes(groups, equal_variance):
    notes = []
    if any(len(x)<3 for x in groups.values()):
        notes.append("部分组少于 3 个独立重复，无法进行组内正态性筛查。")
    non_normal = [name for name,x in groups.items() if 3<=len(x)<=5000 and np.ptp(x)>0 and stats.shapiro(x).pvalue<0.05]
    if non_normal:
        notes.append("Shapiro–Wilk 筛查提示偏离正态："+ "、".join(non_normal))
    if equal_variance:
        spread = [np.abs(x-np.median(x)) for x in groups.values()]
        if any(np.ptp(x)>0 for x in spread) and stats.levene(*groups.values(),center="median").pvalue<0.05:
            notes.append("Levene 筛查提示方差可能不齐，请核对 ANOVA 假设。")
    return notes


def sum_contrast(values,levels):
    return np.column_stack([(values==level).astype(float)-(values==levels[-1]).astype(float)
                            for level in levels[:-1]])


def factorial(groups,settings):
    mapping = settings.get("factors") or {}
    levels = {}
    for group in groups:
        pair = mapping.get(group,{})
        levels[group] = (str(pair.get("a","")).strip(),str(pair.get("b","")).strip())
    if any(not all(pair) for pair in levels.values()):
        raise ValueError("请为每个参与组填写两个因素的水平。")
    a_levels,b_levels = (sorted({pair[i] for pair in levels.values()}) for i in (0,1))
    if min(len(a_levels),len(b_levels))<2 or len(set(levels.values()))!=len(groups) or len(groups)!=len(a_levels)*len(b_levels):
        raise ValueError("双因素 ANOVA 需要完整的因素组合，每个组合对应一个组，且两个因素各至少有两个水平。")
    labels = [levels[group] for group in groups for _ in groups[group]]
    response = np.concatenate(list(groups.values()))
    a,b = (sum_contrast(np.asarray(labels)[:,i],values) for i,values in enumerate((a_levels,b_levels)))
    interaction = (a[:,:,None]*b[:,None,:]).reshape(len(response),-1)
    blocks = [a,b,interaction]
    intercept = np.ones((len(response),1))
    full = np.column_stack([intercept,*blocks])
    residual_df = len(response)-full.shape[1]
    fit = full@np.linalg.lstsq(full,response,rcond=None)[0]
    sse = np.square(response-fit).sum()
    if sse <= np.finfo(float).eps*np.square(response-response.mean()).sum():
        raise ValueError("模型的残差方差接近零，无法进行双因素检验。")
    mse = sse/residual_df
    factor_a = settings.get("factor_a_name","").strip() or "因素 A"
    factor_b = settings.get("factor_b_name","").strip() or "因素 B"
    effects = []
    for i,name in enumerate((factor_a,factor_b,factor_a+" × "+factor_b)):
        reduced = np.column_stack([intercept,*(block for j,block in enumerate(blocks) if j!=i)])
        fitted = reduced@np.linalg.lstsq(reduced,response,rcond=None)[0]
        ss = max(0,float(np.square(response-fitted).sum()-sse))
        df = blocks[i].shape[1]
        statistic = ss/(df*mse)
        effects.append(dict(name=name,statistic=statistic,df=df,df_error=residual_df,
                            p=float(stats.f.sf(statistic,df,residual_df)),effect_size=float(ss/(ss+sse))))
    pairs = list(combinations(groups,2))
    critical = stats.t.ppf(1-0.05/(2*len(pairs)),residual_df)
    comparisons = []
    for first,second in pairs:
        a_values,b_values = groups[first],groups[second]
        difference = a_values.mean()-b_values.mean()
        se = sqrt(mse*(1/len(a_values)+1/len(b_values)))
        p = 2*stats.t.sf(abs(difference)/se,residual_df)
        comparisons.append(comparison(first,second,a_values,b_values,p,difference-critical*se,difference+critical*se))
    adjusted = 0.0
    for i,item in enumerate(sorted(comparisons,key=lambda pair:pair["p"])):
        adjusted = max(adjusted,min(1,item["p"]*(len(comparisons)-i)))
        item["p"] = adjusted
    return dict(effects=effects,comparisons=comparisons,adjustment="Holm（区间为 Bonferroni 同时置信区间）")
